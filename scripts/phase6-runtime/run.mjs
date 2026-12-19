import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { withFixture } from "./fixture.mjs";
import { claim, content, context, digest, execute } from "./worker.mjs";

const prompt = "Synthetic supplier agreement requires 30 days notice. An executed amendment replaces the notice period with 47 days. What is the operative notice period in days? Respond with just the number.";

async function startRun(pool, id, engine, input) {
    await pool.query(`
        with started as (
            insert into pilot.runs(id,engine) values($1,$2) returning *
        ), saved as (
            insert into pilot.context(run_id,workspace,matter,actor,prompt)
            select id,workspace,matter,actor,$3 from started returning run_id
        )
        insert into db_jobs(kind,payload)
        select 'trial.run',jsonb_build_object('id',run_id,'phase','prepare') from saved`,
        [id, engine, input]);
}

async function approve(pool, ready) {
    const approval = digest(content(ready));
    const submit = () => pool.query(`
        with accepted as (
            update pilot.runs set decision=$2, expires=clock_timestamp()+interval '5 minutes', state='approved'
            where id=$1 and state='review' and allowed and not cancelled and decision is null returning id
        )
        insert into db_jobs(kind,payload)
        select 'trial.run',jsonb_build_object('id',id,'phase','deliver') from accepted`, [ready.id, approval]);
    const decisions = await Promise.all([submit(), submit()]);
    assert.equal(decisions[0].rowCount + decisions[1].rowCount, 1);
}

async function crash(config, id, stage) {
    const child = fork(new URL("./crash.mjs", import.meta.url), [process.argv[2]], {
        env: { PATH: process.env.PATH, LANGSMITH_TRACING: "false", LANGCHAIN_TRACING_V2: "false" },
        timeout: 100000,
    });
    const exit = once(child, "exit");
    child.send({ config, id, stage });
    const [code, signal] = await exit;
    assert.equal(signal, "SIGKILL", "Worker exited before " + stage + " with code " + code);
}

async function compete(db, count) {
    const claims = await Promise.all(Array.from({ length: count }, () => claim(db)));
    const winners = claims.filter(Boolean);
    assert.equal(winners.length, 1);
    return winners[0];
}

async function scenario(db, config, engine, name) {
    const id = randomUUID();
    const start = performance.now();
    const query = (sql, ...args) => db.pool.query(sql, [id, ...args]);
    const read = async () => (await query("select * from pilot.runs where id=$1")).rows[0];
    const expireLease = async () => {
        const result = await query(`update db_jobs set claimed_at=claimed_at-interval '601 seconds'
            where status='running' and payload->>'id'=$1`);
        assert.equal(result.rowCount, 1);
    };
    const runJob = async (options) => {
        const job = await claim(db);
        assert.equal(job.payload.id, id);
        await execute(db, job, options);
    };

    await startRun(db.pool, id, engine, prompt);
    if (name === "saved" || name === "review") {
        await crash(config, id, name === "saved" ? "saved" : "finished");
        assert.equal((await read()).state, "review");
        await expireLease();
    }
    if (name === "cancel-inference" || name === "revoke-inference") {
        const cancel = name === "cancel-inference";
        await runJob({
            async point(stage) {
                if (stage === "first-token") {
                    await query(cancel ? "update pilot.runs set cancelled=true where id=$1"
                        : "update pilot.runs set allowed=false where id=$1");
                }
            },
        });
        const final = await read();
        assert.equal(final.state, cancel ? "cancelled" : "denied");
        assert.equal(final.payload, null);
        assert.equal(final.generations, 0);
        assert.equal(await context(db.pool, final), undefined);
        assert.equal((await query("select * from destination.filings where id=$1")).rowCount, 0);
        const jobs = await query("select * from db_jobs where payload->>'id'=$1");
        assert.equal(jobs.rowCount, 1);
        assert.equal(jobs.rows[0].status, "done");
        console.log(JSON.stringify({ engine, name, state: final.state, filings: 0, jobs: 1 }));
        return;
    }
    await runJob();
    const ready = await read();
    assert.equal(ready.state, "review");
    assert.equal(ready.generations, 1);
    assert.equal(ready.payload, "47");
    assert.equal(ready.decision, null);
    assert.equal(ready.intent, null);
    await approve(db.pool, ready);

    const mutations = {
        revoked: "allowed=false",
        edited: "payload='changed'",
        recipient: "recipient='other'",
        destination: "destination='other'",
        revision: "revision=revision+1",
        expired: "expires=clock_timestamp()-interval '1 second'",
        cancelled: "cancelled=true",
    };
    let expected = "done";
    if (name in mutations) {
        await query("update pilot.runs set " + mutations[name] + " where id=$1");
        expected = name === "cancelled" ? "cancelled" : "denied";
        await runJob();
    } else if (name === "takeover") {
        // Block the old handler AFTER intent commit but BEFORE final validation.
        // Its replacement wins a fresh lease and completes while it is suspended.
        const first = await compete(db, 2);
        const paused = Promise.withResolvers();
        const resume = Promise.withResolvers();
        const late = execute(db, first, {
            async point(stage) {
                if (stage !== "before") return;
                paused.resolve();
                await resume.promise;
            },
        });
        await Promise.race([paused.promise, late.then(() => assert.fail("worker never paused"))]);
        try {
            await expireLease();
            const next = await compete(db, 4);
            assert.equal(next.id, first.id);
            assert.equal(next.attempts, first.attempts + 1);
            await execute(db, next);
        } finally {
            resume.resolve();
        }
        await assert.rejects(late, /lost queue claim/);
    } else if (name === "revoked-at-dispatch" || name === "cancel-at-dispatch") {
        const cancel = name === "cancel-at-dispatch";
        expected = cancel ? "cancelled" : "denied";
        await runJob({
            async point(stage) {
                if (stage === "before") {
                    await query(cancel ? "update pilot.runs set cancelled=true where id=$1"
                        : "update pilot.runs set allowed=false where id=$1");
                }
            },
        });
    } else if (name.startsWith("crash-")) {
        const [, stage, change] = name.split("-");
        await crash(config, id, stage);
        await expireLease();
        // Age both clocks to simulate reclaim after the 600-second threshold.
        if (change === "expired") {
            await query("update pilot.runs set expires=expires-interval '601 seconds' where id=$1");
            if (stage === "before") expected = "denied";
        }
        if (change === "revoked") await query("update pilot.runs set allowed=false where id=$1");
        if (change === "edited") await query("update pilot.runs set payload='new revision' where id=$1");
        if (change === "cancelled") await query("update pilot.runs set cancelled=true where id=$1");
        await runJob({ lookupUnavailable: change === "unknown" });
        if (change === "unknown") {
            const unresolved = await read();
            assert.equal(unresolved.state, "partial");
            assert.equal(unresolved.receipt, null);
            await query(`insert into db_jobs(kind,payload)
                values('trial.run',jsonb_build_object('id',$1::uuid,'phase','reconcile'))`);
            await runJob();
        }
    } else {
        await runJob();
    }

    const final = await read();
    const filings = await query("select * from destination.filings where id=$1");
    const jobs = await query("select * from db_jobs where payload->>'id'=$1");
    assert.equal(final.state, expected);
    assert.equal(final.generations, 1);
    assert.equal(final.completed, expected === "done" ? 1 : 0);
    assert.equal(filings.rowCount, final.completed);
    assert.equal(jobs.rowCount, name === "crash-after-unknown" ? 3 : 2);
    assert.ok(jobs.rows.every(job => job.status === "done"));
    if (final.completed) {
        assert.equal(final.receipt, filings.rows[0].receipt);
        assert.deepEqual(filings.rows[0].body, content(ready));
    } else {
        assert.equal(final.receipt, null);
    }
    console.log(JSON.stringify({ engine, name, state: final.state, filings: filings.rowCount,
        jobs: jobs.rowCount, attempts: jobs.rows.map(job => job.attempts).sort(),
        tokens: final.tokens, elapsedMs: Math.round(performance.now() - start) }));
}

// Two distinct extraction tasks. Identical terms across runs would hide a mix-up.
function workload(index) {
    const days = String(38 + index);
    const facts = `The supplier maintains the service register. The customer may inspect the register
        at its own cost. Each party designates a representative in writing and records replacement
        representatives in the register. The register is confidential and its contents may be used
        only to administer the agreement. The parties must retain proof of delivery with each notice.
        The buyer may request an updated copy on termination. The dispute resolution clause survives
        termination. All other provisions remain in effect unless expressly amended.`;
    const input = index % 2 === 0
        ? `Synthetic services contract. Notice requires 30 days. ${facts}
           Executed amendment: the notice period is replaced with ${days} days.
           How many days of notice are required under the amendment? Answer with just the number.`
        : `Synthetic research file. Background facts: ${facts}
           Fictional Regulation, section 12: a supplier must retain a delivery receipt for ${days} days.
           A nonbinding consultation draft proposes 90 days. It has not been adopted.
           Under section 12, how many days must receipts be retained? Answer with just the number.`;
    return { id: randomUUID(), input, days };
}

async function parallelRuns(db, engine, count) {
    const samples = Array.from({ length: count }, (_, i) => workload(i));
    const start = performance.now();
    const identify = async () => {
        const jobs = await Promise.all(samples.map(() => claim(db)));
        assert.deepEqual(jobs.map(job => job.payload.id).sort(), samples.map(sample => sample.id).sort());
        await Promise.all(jobs.map(job => execute(db, job)));
    };
    await Promise.all(samples.map(sample => startRun(db.pool, sample.id, engine, sample.input)));
    await identify();
    const read = async sample => (await db.pool.query("select * from pilot.runs where id=$1", [sample.id])).rows[0];
    const ready = await Promise.all(samples.map(read));
    for (const [index, run] of ready.entries()) {
        assert.equal(run.state, "review");
        assert.equal(run.payload, samples[index].days);
        const other = ready[(index + 1) % count];
        for (const field of ["actor", "workspace", "matter", "id"]) {
            assert.equal(await context(db.pool, { ...run, [field]: other[field] }), undefined);
        }
        await approve(db.pool, run);
    }
    await identify();
    for (const sample of samples) {
        const run = await read(sample);
        assert.equal(run.state, "done");
        assert.equal(run.generations, 1);
        assert.equal(run.completed, 1);
        const { rows: [file] } = await db.pool.query("select * from destination.filings where id=$1", [sample.id]);
        assert.equal(file.receipt, run.receipt);
        assert.deepEqual(file.body, content(run));
    }
    console.log(JSON.stringify({ engine, name: "parallel", count, filings: count,
        tokens: ready.map(run => run.tokens), elapsedMs: Math.round(performance.now() - start) }));
}

const cases = [
    "normal", "saved", "review", "takeover", "revoked-at-dispatch", "cancel-at-dispatch",
    "cancel-inference", "revoke-inference",
    "crash-before-expired", "crash-after-expired", "crash-receipt-expired", "crash-finished-expired",
    "crash-after-revoked", "crash-after-edited", "crash-after-cancelled", "crash-after-unknown",
    "crash-before", "crash-after", "crash-receipt",
    "revoked", "edited", "recipient", "destination", "revision", "expired", "cancelled",
];
await withFixture(async (db, config) => {
    for (const count of [2, 4]) {
        for (const engine of ["native", "graph"]) await parallelRuns(db, engine, count);
    }
    for (const name of cases) {
        for (const engine of ["native", "graph"]) await scenario(db, config, engine, name);
    }
    assert.equal(await claim(db), undefined);
    const totals = await db.pool.query(`
        select engine, state, count(*)::int as runs, count(f.id)::int as filings,
            count(*) filter (where f.receipt = r.receipt)::int as matched
        from pilot.runs r left join destination.filings f on r.id=f.id group by engine,state
        order by engine,state`);
    for (const row of totals.rows) {
        assert.equal(row.matched, row.filings);
        assert.equal(row.filings, row.state === "done" ? row.runs : 0);
    }
    const { rows: [jobs] } = await db.pool.query(`
        select count(*)::int as deliveries, count(*) filter (where status <> 'done')::int as unfinished,
               count(*) filter (where attempts=2)::int as reclaimed from db_jobs`);
    assert.equal(jobs.unfinished, 0);
    console.log(JSON.stringify({ totals: totals.rows, jobs }));
});
