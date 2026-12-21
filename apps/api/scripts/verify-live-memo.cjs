const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const JSZip = require("jszip");

exports.verifyMemo = async function ({ a, b, orgA, matterA, otherMatter, call, rest, check, until, sql, apiUrl,
    startWorker, stopWorker, restartApi, evidence, browser }) {
    const root = "/projects/" + matterA.id + "/research";
    const base = root + "/drafts";
    const read = run => call(a, base + "/" + run.id);
    const decide = (run, action, extra = {}, expected = [200]) => call(a, base + "/" + run.id, {
        action, ...(["retry", "cancel"].includes(action) ? {} : { revision: run.revision, checkpoint: run.checkpoint }), ...extra,
    }, "POST", expected);
    const file = run => fetch(apiUrl + base + "/" + run.id + "/file/" + run.checkpoint, {
        headers: { Authorization: "Bearer " + a.token },
    });
    const withdraw = run => sql(`do $$ declare result jsonb; begin
        result := public.research_ai_run('${matterA.id}','${orgA.id}','${a.id}',
        'read','${run.id}','{}',null,'[]',true);
        if result->>'status' is distinct from 'partial' or result->'input'->'versions' is distinct from '[]'::jsonb then
            raise exception 'Incomplete coverage exposed the draft';
        end if;
    end $$;`);
    const { scenario } = await call(a, base);
    const request = () => ({ id: randomUUID(), ...scenario });
    const start = () => call(a, base, request());
    let run;
    evidence.runtime.ai = "Live Ollama Qwen2.5 3B, synthetic facts and Ontario s. 19";
    await check("Bounded retrieval, private source decision, denied provider and cancellation before drafting", async () => {
        await call(b, base, undefined, "GET", [404]);
        await call(a, base.replace(matterA.id, otherMatter.id), undefined, "GET", [404]);
        await call(a, base, { ...request(), question: "What is federal law?" }, "POST", [400]);
        await call(a, base, { ...request(), finding: "supplied conclusion" }, "POST", [400]);
        const input = request();
        run = await call(a, base, input);
        assert.equal((await call(a, base, input)).id, run.id);
        assert.equal(run.input.phase, "sources");
        assert.deepEqual(run.passages.map(p => p.section_id), ["19", "3-1", "26", "28", "31"]);
        assert.equal(run.input.versions.length, 0);
        await decide(run, "draft", {}, [503]);
        const stopped = await decide(await start(), "cancel");
        assert.equal(stopped.status, "cancelled");
        assert.equal((await rest("/db_jobs?kind=eq.research.draft")).length, 0);
        assert.equal((await rest("/research_memos")).length, 0);
    });
    await restartApi({ NORTHWRIT_MEMO_MODEL: "ollama/qwen2.5:3b" });
    await startWorker();
    await check("Missing sources block drafting and the same run resumes after a worker restart", async () => {
        withdraw(run);
        const blocked = await read(run);
        assert.equal(blocked.status, "partial");
        await decide(run, "draft", {}, [409]);
        await stopWorker();
        await startWorker();
        const resumed = await decide(blocked, "retry");
        assert.equal(resumed.id, run.id);
        assert.notEqual(resumed.checkpoint, run.checkpoint);
        await decide(run, "draft", {}, [409]);
        run = resumed;
    });
    await check("Stop active inference without retaining output or saving a memo", async () => {
        const active = await start();
        await decide(active, "draft");
        await until("active model request", async () => (await read(active)).events.at(-1).event === "inference", 30000);
        assert.equal((await decide(active, "cancel")).status, "cancelled");
        await until("cancelled worker", async () => !(await rest("/db_jobs?kind=eq.research.draft&status=eq.running")).length, 30000);
        assert.deepEqual((await read(active)).input.versions, []);
        assert.equal((await rest("/research_memos")).length, 0);
    });
    await check("Live generation preserves five attributed provisions and one editable application", async () => {
        await decide(run, "draft");
        run = await until("live memo", async () => {
            const next = await read(run);
            return !["running", "queued"].includes(next.status) && next;
        }, 285000);
        assert.equal(run.input.phase, "claims", JSON.stringify(run.events));
        const draft = run.input.versions[0];
        assert.equal(draft.claims.length, 6);
        assert.deepEqual(draft.claims.filter((_, i) => i !== 1).map(c => c.text), run.passages.map(p => p.text));
        assert.deepEqual(draft.fields, { offer: "email", acceptance: "email", differentMethod: "no", electronicForm: "permitted" });
        assert.match(draft.claims[1].text, /email/i);
        assert.match(draft.claims[1].text, /offer/i);
        assert.match(draft.claims[1].text, /accept/i);
        assert.match(draft.claims[1].text, /does not establish an enforceable contract/i);
        assert.equal((await rest("/research_memos")).length, 0);
        await decide(run, "approve", {}, [409]);
        assert.equal((await file(run)).status, 409);
        evidence.generation = { ...run.events.at(-1), analysis: draft.claims[1].text };
        assert(evidence.generation.outputTokens > 0);
    });
    await check("Recover the single draft after restoring an identical source", async () => {
        const original = run;
        withdraw(run);
        assert.equal((await read(run)).status, "partial");
        run = await decide(run, "retry");
        assert.notEqual(run.checkpoint, original.checkpoint);
        assert.equal(run.input.phase, "claims");
        assert.deepEqual(run.input.versions, original.input.versions);
        assert.equal(run.input.attempts, 1);
    });
    const revised = "The supplier may express the offer by email and the buyer may accept by the invited reply because they agreed to email and chose no different method. This addresses form only.";
    await check("CiteCheck, revision, stale decisions, atomic save and DOCX verification", async () => {
        const checks = ["Electronic expression, contracting out and form alone", "Email method applied to these facts",
            "Consent to electronic form", "Specific legal and transmission rules preserved",
            "Prescribed legal requirements excluded", "Excluded documents and title exception"].map(rationale => ({ state: "verified", rationale }));
        const first = run;
        run = await decide(run, "assess", { checks: checks.map((item, i) => i === 1
            ? { state: "unverified", rationale: "State the invited reply and limit the conclusion to form." } : item) });
        assert.equal(run.input.phase, "changes");
        await decide(run, "approve", {}, [409]);
        run = await decide(run, "revise", { analysis: revised });
        assert.deepEqual(run.input.versions[0].claims, first.input.versions[0].claims);
        assert.equal(run.revision, 2);
        await decide(first, "assess", { checks }, [409]);
        run = await decide(run, "assess", { checks });
        const approved = await decide(run, "approve");
        assert.equal(approved.status, "completed");
        assert.equal((await decide(run, "approve")).memo_id, approved.memo_id);
        const memo = await call(a, root + "/memos/" + approved.memo_id);
        assert.equal(memo.finding, approved.input.versions[1].finding);
        assert.equal((await call(a, root + "/memos/" + memo.id + "/assessments")).items.length, 6);
        const response = await file(approved);
        assert.equal(response.status, 200);
        const zip = await JSZip.loadAsync(await response.arrayBuffer());
        const xml = await zip.file("word/document.xml").async("string");
        assert(xml.includes(revised) && xml.includes("Approved revision 2"));
        for (const passage of run.passages) assert(xml.includes(passage.content_sha256));
        // Simulate two independent dependency changes on the same approval.
        // Leave the fixture intact for the subsequent withdrawal and browser checks.
        sql(`begin;
            update public.organizations set deleted_at=now(), purge_after=now()+interval '30 days' where id='${orgA.id}';
            do $$ begin
                perform public.research_ai_run('${matterA.id}','${orgA.id}','${a.id}','read','${run.id}','{}',null,'[]',true);
                raise exception 'Inactive organization still had access';
            exception when no_data_found then null;
            end $$;
            rollback;
            begin;
            insert into public.research_assessments(id,memo_id,reviewer_id,claim,rationale,state,evidence)
            values(gen_random_uuid(),'${memo.id}','${a.id}','Revisit form','Additional review needed','unverified','[]');
            do $$ declare result jsonb; begin
                result := public.research_ai_run('${matterA.id}','${orgA.id}','${a.id}','read','${run.id}','{}',
                    null,$catalog$${JSON.stringify(run.passages)}$catalog$::jsonb,true);
                if result->>'status' is distinct from 'partial' or
                   result->'events'->-1->>'event' is distinct from 'assessment_changed' then
                    raise exception 'New assessment did not invalidate approval';
                end if;
            end $$;
            rollback;`);
        withdraw(approved);
        assert.equal((await file(approved)).status, 409);
        assert.equal((await read(approved)).status, "partial");
        assert.equal((await rest("/research_memos")).length, 1);
    });
    if (browser) await check("Chromium completes an independent live memo and reopens its citations", browser);
};
