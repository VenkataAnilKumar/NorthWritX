import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { api, trial } from "./fixture.mjs";

const { processClaimedJob, STALE_SECONDS } = api("./dist/lib/dbq/runner.js");

export function content(run) {
    return [run.workspace, run.matter, run.actor, run.id, "file", run.destination,
        run.recipient, run.revision, run.payload];
}

export function digest(payload) {
    return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export async function claim(db) {
    const { data, error } = await db.rest.rpc("claim_db_jobs", {
        p_limit: 1, p_stale_seconds: STALE_SECONDS,
    });
    assert.ifError(error);
    return data[0];
}

// Serialize each domain transition against takeover and permission changes.
// The queue runner's own fence only covers the final db_jobs update.
async function transition(pool, job, action) {
    const client = await pool.connect();
    try {
        await client.query("begin");
        const owner = await client.query(`
            select id from db_jobs where id=$1 and status='running'
                and attempts=$2 and claimed_at=$3
                and claimed_at > clock_timestamp() - make_interval(secs => $4)
            for update`, [job.id, job.attempts, job.claimed_at, STALE_SECONDS]);
        assert.equal(owner.rowCount, 1, "lost queue claim");
        const { rows: [run] } = await client.query(
            "select * from pilot.runs where id=$1 for update", [job.payload.id]);
        const result = await action(client, run);
        await client.query("commit");
        return result;
    } catch (error) {
        await client.query("rollback");
        throw error;
    } finally {
        client.release();
    }
}

export async function context(client, run) {
    const { rows } = await client.query(`
        select c.prompt from pilot.context c join pilot.runs r on r.id=c.run_id
        where r.allowed and not r.cancelled and c.run_id=$1
            and c.workspace=$2 and c.matter=$3 and c.actor=$4
            and r.workspace=c.workspace and r.matter=c.matter and r.actor=c.actor`,
        [run.id, run.workspace, run.matter, run.actor]);
    return rows[0]?.prompt;
}

async function generate(pool, job, hooks) {
    const prompt = await transition(pool, job, async (client, run) => {
        if (run.state !== "new") return;
        if (!run.allowed || run.cancelled) return stop(client, run);
        const input = await context(client, run);
        assert.ok(input, "missing authorized context");
        return input;
    });
    if (!prompt) return;
    const response = await fetch("http://127.0.0.1:11594/api/generate", {
        method: "POST", signal: AbortSignal.timeout(90000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            model: "qwen2.5:3b", stream: true, keep_alive: "15m",
            options: { temperature: 0, seed: 23, num_ctx: 2048, num_predict: 12 },
            prompt,
        }),
    });
    assert.ok(response.ok);
    let answer = "";
    let tokens;
    for await (const line of createInterface({ input: Readable.fromWeb(response.body) })) {
        const chunk = JSON.parse(line);
        if (!answer && chunk.response) await hooks.point("first-token");
        answer += chunk.response;
        if (chunk.done) tokens = chunk.prompt_eval_count + chunk.eval_count;
    }
    assert.ok(tokens && answer.trim());
    await transition(pool, job, async (client, run) => {
        if (run.state !== "new") return;
        if (!run.allowed || run.cancelled) return stop(client, run);
        await client.query(`update pilot.runs set state='review', payload=$2,
            generations=generations+1, tokens=$3 where id=$1`,
            [run.id, answer.trim(), tokens]);
    });
    await hooks.point("saved");
}

async function stop(client, run) {
    await client.query("update pilot.runs set state=$2 where id=$1",
        [run.id, run.cancelled ? "cancelled" : "denied"]);
}

async function permitted(client, run) {
    const { rows: [time] } = await client.query("select clock_timestamp() < $1::timestamptz as valid", [run.expires]);
    return time.valid && run.allowed && !run.cancelled && run.decision === digest(content(run));
}

async function dispatch(pool, job, hooks) {
    // The persisted intent is immutable, even when the proposed revision changes.
    const pending = await transition(pool, job, async (client, run) => {
        if (run.state === "dispatching" || run.state === "partial") return true;
        if (run.state !== "approved") return false;
        if (!await permitted(client, run)) return stop(client, run);
        await client.query("update pilot.runs set intent=$2,state='dispatching' where id=$1",
            [run.id, JSON.stringify(content(run))]);
        return true;
    });
    if (!pending) return;
    await hooks.point("before");

    const recorded = await transition(pool, job, async (client, run) => {
        if (!["dispatching", "partial"].includes(run.state)) return false;
        assert.equal(digest(run.intent), run.decision);
        if (run.receipt) return true;
        if (hooks.lookupUnavailable) {
            await client.query("update pilot.runs set state='partial' where id=$1", [run.id]);
            return false;
        }

        // Separate connection and commit simulate the independent destination.
        // Discover prior effects before checking eligibility for a fresh write.
        let { rows: [filed] } = await pool.query("select * from destination.filings where id=$1", [run.id]);
        if (!filed) {
            if (!await permitted(client, run)) return stop(client, run);
            const inserted = await pool.query(
                "insert into destination.filings(id,body) values ($1,$2) returning *",
                [run.id, JSON.stringify(run.intent)]);
            filed = inserted.rows[0];
            await hooks.point("after");
        }
        assert.deepEqual(filed.body, run.intent);
        await client.query("update pilot.runs set receipt=$2 where id=$1", [run.id, filed.receipt]);
        return true;
    });
    if (!recorded) return;
    await hooks.point("receipt");
    await transition(pool, job, (client, run) => client.query(`
        update pilot.runs set state='done',completed=completed+1
        where id=$1 and state in ('dispatching','partial') and receipt is not null`, [run.id]));
}

async function graphRun(pool, job, hooks, run) {
    const { StateGraph, Annotation, START, END, interrupt, Command } = trial("@langchain/langgraph");
    const { PostgresSaver } = trial("@langchain/langgraph-checkpoint-postgres");
    const state = Annotation.Root({ ref: Annotation() });
    const ref = run.id;
    const graph = new StateGraph(state)
        .addNode("extract", async () => {
            // A crash can separate the committed result from the graph checkpoint.
            if (run.state === "new") await generate(pool, job, hooks);
            return { ref };
        })
        .addNode("review", () => {
            assert.equal(interrupt({ ref }), ref);
            return { ref };
        })
        .addNode("dispatch", async () => {
            await dispatch(pool, job, hooks);
            return { ref };
        })
        .addEdge(START, "extract").addEdge("extract", "review")
        .addEdge("review", "dispatch").addEdge("dispatch", END)
        .compile({ checkpointer: new PostgresSaver(pool, undefined, { schema: "graphs" }) });

    const options = { configurable: { thread_id: ref }, durability: "sync" };
    if (job.payload.phase === "prepare") return graph.invoke({ ref }, options);
    let saved = await graph.getState(options);
    if (saved.next.includes("extract")) {
        await graph.invoke(null, options);
        saved = await graph.getState(options);
    }
    assert.ok(saved.next.length, "missing graph continuation");
    const input = saved.next.includes("review") ? new Command({ resume: ref }) : null;
    return graph.invoke(input, options);
}

export async function execute(db, job, hooks = {}) {
    const { pool, rest } = db;
    const controls = { point: () => {}, ...hooks };
    let failure;
    const handle = async () => {
        try {
            const run = await transition(pool, job, (_, current) => current);
            if (["done", "denied", "cancelled"].includes(run.state)) return;
            if (job.payload.phase === "prepare") {
                if (run.state !== "new") return;
            } else if (job.payload.phase === "reconcile") {
                assert.equal(run.state, "partial");
                return await dispatch(pool, job, controls);
            } else {
                assert.equal(job.payload.phase, "deliver");
                if (!["approved", "dispatching"].includes(run.state)) return;
            }
            if (run.engine === "graph") await graphRun(pool, job, controls, run);
            else if (run.state === "new") await generate(pool, job, controls);
            else await dispatch(pool, job, controls);
            await controls.point("finished");
        } catch (error) {
            failure = error;
            throw error;
        }
    };
    await processClaimedJob(rest, { "trial.run": handle }, job);
    if (failure) throw failure;
}
