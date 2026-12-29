const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

exports.prepareAgents = async function ({ a, b, orgA, matterA, otherMatter, call, check, rest, docx, upload, until, builderOnly, libraryBrowser, teamBrowser, sql }) {
    const drafts = "/projects/" + matterA.id + "/work-products";
    const inbox = drafts + "/agent-runs";
    const agreement = "The notice period is 30 days.";
    const amendment = "Executed amendment: replace the original notice clause with 47 days.";
    const title = "Synthetic supply agreement";
    const bookName = "Supplier renewal policy";
    let origin, book;
    if (!builderOnly) await check("Agent list isolates private histories and rejects supplied identity", async () => {
        await call(b, inbox, undefined, "GET", [404]);
        await call(a, inbox + "?actor=" + b.id, undefined, "GET", [400]);
        const history = await call(a, inbox);
        assert(history.items.some(item => item.agent === "memo"));
        assert(history.items.every(item => !("input" in item || "report" in item || "checkpoint" in item)));
        const foreign = inbox.replace(matterA.id, otherMatter.id);
        assert.deepEqual((await call(a, foreign)).items, []);
        await call(a, foreign + "?before=" + history.items[0].id, undefined, "GET", [404]);
        assert.deepEqual((await call(a, inbox + "?view=approvals")).items, []);
    });
    await check("Index two contract sources and exercise a pinned specialist from the shared queue", async () => {
        const sources = [];
        for (const [name, text] of [["Agreement", agreement + " See Schedule A."], ["Amendment", amendment]]) {
            const result = await upload(a, name + ".docx", await docx(text), { scope: "project", project_id: matterA.id });
            const file = await call(a, "/single-documents/" + result.file.result.id);
            await until("indexed " + name, async () => (await rest("/rpc/read_document_text", {
                p_user_id: a.id, p_user_email: a.email, p_document_id: file.id, p_version_id: file.current_version_id,
            }))?.status === "ready");
            sources.push({ document_id: file.id, version_id: file.current_version_id, content_sha256: file.content_sha256 });
        }
        book = await call(a, "/playbooks", { name: bookName, workspace: orgA.id });
        await call(a, "/playbooks/" + book.id, { content: { name: bookName, rules: [
            { id: "notice", name: "Notice", concept: "Notice period ceiling",
                standard: { name: "Standard", criteria: "The notice period must not exceed 45 days." } },
        ] } }, "PUT");
        origin = await call(a, drafts, { request_id: randomUUID(), expected_version_id: null, title,
            body: "Review notice.", scope: "Supplier renewal", assumptions: "Synthetic test", sources });
        const path = drafts + "/" + origin.work_product.id + "/versions/" + origin.version.id;
        const scope = { playbook_id: book.id, rule_id: "notice", original: { source_index: 0, excerpt: agreement },
            amendment: { source_index: 1, excerpt: amendment } };
        const preview = await call(a, path + "/notice-review", scope);
        assert.equal(preview.excess_days, 2);
        const team = { drafting: "findings-drafting@1", critic: "completeness-critic@1", max_passes: 2 };
        const request = { scope, preview_sha256: preview.preview_sha256, request_id: randomUUID(), intake: {
            goal: "check_notice_ceiling", output: "private_report",
            project_id: matterA.id, product_id: origin.work_product.id, version_id: origin.version.id,
            rule_sha256: preview.rule.snapshot_sha256, original_version_id: sources[0].version_id,
            amendment_version_id: sources[1].version_id, ...(builderOnly && !libraryBrowser && { team }),
        } };
        const run = await call(a, path + "/notice-runs", request);
        const pending = await until("approval in Agents", async () => {
            const status = await call(a, path + "/notice-runs/" + run.id);
            if (status.status === "failed") throw new Error("Review failed at " + status.events.at(-1).event);
            return (await call(a, inbox + "?view=approvals")).items.find(item => item.id === run.id);
        }, 30000);
        assert.equal(pending.agent, "contract");
        assert.equal(pending.product_id, origin.work_product.id);
        assert.equal(pending.version_id, origin.version.id);
        const detail = path + "/notice-runs/" + run.id;
        assert.equal((await call(a, detail)).handoff.skill, "notice-report@1");
        await call(b, detail, undefined, "GET", [404]);
        if (builderOnly) {
            const library = "/agent-library?workspace=" + orgA.id;
            const queue = await call(a, library);
            assert.equal(queue.pending_count, 1);
            assert.equal(queue.pending[0].id, run.id);
            assert(!("input" in queue.pending[0] || "checkpoint" in queue.pending[0]));
            if (!libraryBrowser) await check("Versioned team, critique, pass limit and human approval", async () => {
                const start = (config, status) => call(a, path + "/notice-runs",
                    { ...request, intake: { ...request.intake, team: config } }, "POST", [status]);
                const review = await call(a, detail);
                assert.equal(review.handoff.drafting, team.drafting);
                assert.equal(review.handoff.critic, team.critic);
                assert.equal(review.handoff.max_passes, 2);
                assert.match(review.report, /Findings only/);
                assert.doesNotMatch(review.report, /Proposed wording for counsel/);
                assert.equal(review.report_id, null);
                assert.deepEqual(review.events.slice(-2).map(item => item.event), ["critique_passed", "prepared"]);
                assert.equal((await start(team, 200)).id, run.id);
                await start({ ...team, critic: "terms-critic@1" }, 409);
                await start({ ...team, drafting: "external@1" }, 400);
                await start({ ...team, tools: ["email"] }, 400);
                await start({ ...team, max_passes: 6 }, 400);

                async function launch(input, config, expected) {
                    const sample = await call(a, path + "/notice-review", input);
                    const result = await call(a, path + "/notice-runs", {
                        ...request, request_id: randomUUID(), scope: input, preview_sha256: sample.preview_sha256,
                        intake: { ...request.intake, team: config },
                    });
                    const url = path + "/notice-runs/" + result.id;
                    const record = await until("team " + expected, async () => {
                        const r = await call(a, url);
                        return r.status === expected && r;
                    });
                    return { url, record };
                }
                const incomplete = { ...scope, missing_schedule: "Schedule A" };
                const blocked = await launch(incomplete, team, "failed");
                assert.equal(blocked.record.events.at(-1).event, "missing_schedule");
                for (const key of ["report", "finding", "checkpoint", "report_id"]) assert.equal(blocked.record[key], null);
                await call(a, blocked.url + "/decisions", { action: "retry", revision: 1 }, "POST", [409]);
                await call(a, blocked.url + "/decisions", { action: "save", revision: 1, checkpoint: "a".repeat(64) }, "POST", [409]);
                const limited = await launch(incomplete, { drafting: "work-product-drafting@1",
                    critic: "terms-critic@1", max_passes: 1 }, "review");
                assert.match(limited.record.report, /Proposed wording for counsel/);
                assert.match(limited.record.report, /Schedule A/);
                // Advance just this disposable fixture's deadline to exercise a spent pass.
                assert.match(limited.record.id, /^[0-9a-f-]{36}$/);
                sql(`update public.agent_runs set review_until=now()-interval '1 second' where id='${limited.record.id}'`);
                assert.equal((await call(a, limited.url)).expired, true);
                await call(a, limited.url + "/decisions", { action: "retry", revision: 1 }, "POST", [409]);
                await call(a, limited.url + "/decisions", { action: "cancel", revision: 1 });

                // Simulate a faulty handoff on a disposable run. Neither the sources nor the rule change.
                const corrupted = await launch(scope, { ...team, max_passes: 3 }, "review");
                assert.match(corrupted.record.id, /^[0-9a-f-]{36}$/);
                assert.equal(corrupted.record.finding.excess_days, 2);
                sql(`update public.agent_runs set review_until=now()-interval '1 second',
                    input=jsonb_set(input,'{finding,excess_days}','12') where id='${corrupted.record.id}'`);
                await call(a, corrupted.url + "/decisions", { action: "retry", revision: 1 });
                const rejected = await until("unsupported claim withheld", async () => {
                    const r = await call(a, corrupted.url);
                    return r.status === "failed" && r;
                });
                assert.equal(rejected.revision, 2);
                assert.equal(rejected.events.at(-1).event, "unsupported_claim");
                for (const key of ["report", "finding", "checkpoint", "report_id"]) assert.equal(rejected[key], null);
                assert(!(await call(a, library)).pending.some(item => item.id === rejected.id));
                await call(a, corrupted.url + "/decisions", { action: "retry", revision: 2 }, "POST", [409]);
                await call(a, corrupted.url + "/decisions", { action: "save", revision: 2,
                    checkpoint: corrupted.record.checkpoint }, "POST", [409]);
            });
            if (!libraryBrowser) await check("Administrator withdrawal stops new, queued, running and pending work until restored", async () => {
                for (const id of [a.id, b.id, orgA.id, matterA.id]) assert.match(id, /^[0-9a-f-]{36}$/);
                const post = (user, data, code = 200) => call(user, library, data, "POST", [code]);
                const current = async () => (await call(a, library)).policy;
                const withdraw = async (withdrawn, code = 200) =>
                    post(a, { action: "policy", policy_revision: (await current()).revision, withdrawn }, code);
                const decide = (url, body, code = 200) => call(a, url + "/decisions", body, "POST", [code]);
                const begin = (config, code = 200) => call(a, path + "/notice-runs", { ...request, request_id: randomUUID(),
                    intake: { ...request.intake, team: config } }, "POST", [code]);
                const settled = (id, status) => until("review " + status, async () => {
                    const row = await call(a, path + "/notice-runs/" + id);
                    return row.status === status && row;
                });
                const terms = { ...team, critic: "terms-critic@1", drafting: "work-product-drafting@1" };
                assert.deepEqual(await current(), { revision: 0, withdrawn: [], can_manage: true, history: [] });

                // Only an owner or administrator of this workspace may change it. A member may read it.
                const attempt = { action: "policy", policy_revision: 0, withdrawn: ["notice-report@1"] };
                await post(b, attempt, 404);
                sql(`insert into public.org_members(org_id,user_id,role) values('${orgA.id}','${b.id}','member')`);
                await post(b, attempt, 404);
                assert.deepEqual((await call(b, library)).policy, { revision: 0, withdrawn: [], can_manage: false, history: null });
                sql(`delete from public.org_members where org_id='${orgA.id}' and user_id='${b.id}'`);
                await call(b, library, undefined, "GET", [404]);
                await call(a, "/agent-library?workspace=personal", attempt, "POST", [404]);
                await post(a, { ...attempt, withdrawn: ["master@1"] }, 400);
                await post(a, { ...attempt, actor: b.id }, 400);
                assert.equal((await current()).revision, 0);

                // Two administrators saving at once cannot overwrite each other.
                const change = role => call(a, library, { action: "policy", policy_revision: 0, withdrawn: [role] }, "POST", [200, 409]);
                const both = await Promise.all([change("findings-drafting@1"), change("completeness-critic@1")]);
                assert.equal(both.filter(row => row.policy).length, 1);
                assert.equal((await current()).revision, 1);
                await withdraw([]);
                await withdraw([]);
                assert.equal((await current()).revision, 2);

                // One specialist: its work stops. A team without it still runs.
                const waiting = await settled((await begin(team)).id, "review");
                const url = path + "/notice-runs/" + waiting.id;
                await withdraw(["findings-drafting@1"]);
                await begin(team, 403);
                await decide(url, { action: "save", revision: 1, checkpoint: waiting.checkpoint }, 403);
                const held = await call(a, url);
                assert.equal(held.status, "review");
                assert.deepEqual(held.withdrawn, ["findings-drafting@1"]);
                for (const key of ["report", "finding", "checkpoint", "report_id", "reviewer_instructions"]) assert.equal(held[key], null);
                const other = await settled((await begin(terms)).id, "review");
                assert.deepEqual(other.withdrawn, []);
                await decide(path + "/notice-runs/" + other.id, { action: "cancel", revision: 1 });
                // Replaying the confirmed request finds the original and starts nothing.
                assert.equal((await call(a, path + "/notice-runs", request)).id, run.id);

                // Builder: a draft keeps the choice for editing. It cannot pass a test.
                await post(a, { action: "install", resource: "contract-notice@1" });
                const input = { name: "Supplier check", minimum_days: 2, workflow: { instructions: "", team },
                    sample: { original: 30, amended: 47, ceiling: 45, missing_schedule: false } };
                const draft = (await post(a, { action: "draft", revision: 0, draft_id: null, input })).draft;
                await post(a, { action: "test", revision: 0, draft_id: draft.id, input }, 403);
                assert.deepEqual((await call(a, library)).draft, draft);
                await withdraw([]);
                const passed = (await post(a, { action: "test", revision: 0, draft_id: draft.id, input })).draft;
                await withdraw(["findings-drafting@1"]);
                await post(a, { action: "save", revision: 0, draft_id: passed.id }, 403);
                assert.deepEqual((await call(a, library)).versions, []);
                await post(a, { action: "discard", revision: 0, draft_id: passed.id });

                // One optional tool: only setups that use it stop.
                const measured = { ...input, workflow: { instructions: "", team: { ...team, comparison: "notice-change@1" } } };
                await withdraw([]);
                const using = (await post(a, { action: "test", revision: 0, draft_id: null, input: measured })).draft;
                assert.equal(using.result.delta, 17);
                await withdraw(["notice-change@1"]);
                await post(a, { action: "save", revision: 0, draft_id: using.id }, 403);
                await post(a, { action: "test", revision: 0, draft_id: using.id, input: measured }, 403);
                const without = (await post(a, { action: "test", revision: 0, draft_id: using.id, input })).draft;
                assert.equal(without.result.status, "passed");
                assert.equal(without.result.delta, null);
                await post(a, { action: "discard", revision: 0, draft_id: without.id });
                const plain = await settled((await begin(team)).id, "review");
                assert.deepEqual(plain.withdrawn, []);
                await decide(path + "/notice-runs/" + plain.id, { action: "cancel", revision: 1 });
                // Only a private preset can put the tool in a run, so pin it on a finished one to check the worker's gate.
                sql(`begin;
                    do $$ declare job uuid; claimed timestamptz := clock_timestamp(); begin
                        insert into public.db_jobs(kind,status,attempts,claimed_at) values('contract.notice','running',1,claimed) returning id into job;
                        update public.agent_runs set status='running',job_id=job,input=jsonb_set(input,'{handoff,comparison}','"notice-change@1"')
                            where id='${waiting.id}';
                        if public.prepare_notice_run(job,1,claimed,null) is not null then raise exception 'withdrawn tool loaded'; end if;
                        if not exists(select 1 from public.agent_runs where id='${waiting.id}' and status='partial'
                            and events->-1->>'event'='agent_withdrawn') then raise exception 'withdrawn tool did not stop the run'; end if;
                    end; $$;
                    rollback;`);

                await withdraw(["notice-report@1"]);
                await post(a, { action: "remove", resource: "contract-notice@1" });
                await post(a, { action: "install", resource: "contract-notice@1" }, 403);
                await begin(terms, 403);

                // A review queued before the withdrawal. The worker claims it afterwards and prepares nothing.
                const requeue = id => sql(`with job as (insert into public.db_jobs(kind,max_attempts) values('contract.notice',1) returning id)
                    update public.agent_runs set status='queued',job_id=job.id,prepared_report=null,checkpoint=null,review_until=null
                    from job where agent_runs.id='${id}'`);
                requeue(waiting.id);
                const stopped = await settled(waiting.id, "partial");
                assert.equal(stopped.events.at(-1).event, "agent_withdrawn");
                await decide(url, { action: "retry", revision: 1 }, 403);

                // A withdrawal after the worker loaded the evidence. Its finished report is not stored.
                sql(`begin;
                    do $$ declare job uuid; claimed timestamptz := clock_timestamp(); loaded jsonb; begin
                        delete from public.agent_policies where org_id='${orgA.id}';
                        insert into public.db_jobs(kind,status,attempts,claimed_at) values('contract.notice','running',1,claimed) returning id into job;
                        update public.agent_runs set status='running',job_id=job where id='${waiting.id}';
                        loaded := public.prepare_notice_run(job,1,claimed,null);
                        if loaded is null then raise exception 'allowed work did not load'; end if;
                        insert into public.agent_policies(org_id,revision,withdrawn) values('${orgA.id}',1,array['notice-report@1']);
                        perform public.prepare_notice_run(job,1,claimed,jsonb_build_object('verdict','passed','critic','${team.critic}',
                            'draft',jsonb_build_object('request_id','${waiting.id}')));
                        if not exists(select 1 from public.agent_runs where id='${waiting.id}' and status='partial'
                            and prepared_report is null and events->-1->>'event'='agent_withdrawn') then
                            raise exception 'withdrawn report was stored'; end if;
                    end; $$;
                    rollback;`);

                await withdraw([]);
                await decide(url, { action: "retry", revision: 1 });
                const restored = await settled(waiting.id, "review");
                assert.deepEqual(restored.withdrawn, []);
                assert.match(restored.report, /Findings only/);
                await decide(url, { action: "cancel", revision: 2 });
                const record = await current();
                assert.equal(record.history[0].revision, record.revision);
                assert.equal(record.history[0].changed_by, a.email);
                assert.deepEqual(record.history[0].withdrawn, []);
                assert.deepEqual(record.history[1].withdrawn, ["notice-report@1"]);
                sql(`do $$ begin if has_table_privilege('service_role','public.agent_policies','SELECT')
                    or has_table_privilege('authenticated','public.agent_policies','INSERT')
                    or has_function_privilege('service_role','public.require_agents(uuid,text[])','EXECUTE')
                    or not exists(select 1 from public.audit_events where action='org.agent_permissions.changed' and org_id='${orgA.id}')
                    then raise exception 'policy storage is exposed or unaudited'; end if; end; $$;`);
            });
            if (libraryBrowser && !teamBrowser) return;
            const first = await call(a, detail);
            await call(a, detail + "/decisions", { action: "save", revision: first.revision, checkpoint: first.checkpoint });
            if (libraryBrowser) return;
            await check("Private setup, failed and stale tests, activation, replay and evidence withdrawal", async () => {
                const route = drafts + "/private-agents";
                const send = (action, revision, fields = {}, code = 200) => call(a, route,
                    { source_run: run.id, action, revision, ...fields }, "POST", [code]);
                await call(b, route, undefined, "GET", [404]);
                const config = { task: "Escalate supplier notice overages", minimum_days: 3 };
                await send("save", 0, { ...config, tools: ["email"] }, 400);
                await check("Workspace registry, audience, duplicate installs, immutable revisions and safe copying", async () => {
                    const change = (data, code = 200) => call(a, library, data, "POST", [code]);
                    const installation = { action: "install", resource: "contract-notice@1" };
                    await call(b, library, undefined, "GET", [404]);
                    await call(a, "/agent-library", undefined, "GET", [400]);
                    await change({ ...installation, actor: b.id }, 400);
                    await change({ ...installation, resource: "research-ai@1" }, 404);
                    await change({ ...installation, resource: "contract-notice@2" }, 400);
                    const both = await Promise.all([change(installation), change(installation)]);
                    for (const result of both) {
                        assert.deepEqual(result.installed, [installation.resource]);
                        assert.equal(result.pending_count, 0);
                        assert.equal(result.sources[0].id, run.id);
                    }
                    const personal = await call(a, "/agent-library?workspace=personal");
                    assert.deepEqual(personal.installed, []);
                    assert.deepEqual(personal.recent, []);
                    const input = { name: config.task, minimum_days: 3, workflow: {
                        instructions: "Confirm the notice address before sharing.",
                        team: { ...team, comparison: "notice-change@1", max_passes: 4 },
                    }, sample: { original: 30, amended: 47, ceiling: 45, missing_schedule: false } };
                    const draft = { action: "draft", revision: 0, draft_id: null, input };
                    await change({ ...draft, input: { ...input, workflow: { ...input.workflow, tools: ["send"] } } }, 400);
                    await change({ ...draft, input: { ...input, result: { status: "passed" } } }, 400);
                    const first = (await change(draft)).draft;
                    assert.deepEqual((await call(a, library)).draft, first);
                    assert.equal((await call(a, "/agent-library?workspace=personal")).draft, null);
                    await change(draft, 409);
                    const version = (id, revision = 0) => ({ action: "save", draft_id: id, revision });
                    await change(version(first.id), 409);
                    const trial = { ...draft, action: "test", draft_id: first.id };
                    const failed = (await change(trial)).draft;
                    assert.equal(failed.result.status, "below_minimum");
                    await change(version(failed.id), 409);
                    input.sample.amended = 48;
                    input.sample.missing_schedule = true;
                    const missing = (await change({ ...trial, draft_id: failed.id })).draft;
                    assert.equal(missing.result.status, "missing_schedule");
                    await change(version(missing.id), 409);
                    input.sample.missing_schedule = false;
                    const passed = (await change({ ...trial, draft_id: missing.id })).draft;
                    assert.deepEqual(passed.result, { status: "passed", excess: 3, delta: 18 });
                    // A task description is editor-only. Only the confirmed, structured settings may be tested.
                    const task = "Flag supplier notice periods at least four days above the playbook limit.";
                    await change({ ...trial, draft_id: passed.id, input: { ...input, task } }, 400);
                    await change({ ...draft, draft_id: passed.id, proposal: { minimum_days: 4 } }, 400);
                    assert.deepEqual((await call(a, library)).draft, passed);
                    const edited = (await change({ ...draft, draft_id: passed.id, input: { ...input, minimum_days: 4 } })).draft;
                    assert.equal(edited.minimum_days, 4);
                    assert.equal(edited.result, null);
                    await change(version(passed.id), 409);
                    await change(version(edited.id), 409);
                    await change({ action: "discard", revision: 0, draft_id: edited.id });
                    const tested = (await change({ ...trial, draft_id: null })).draft;
                    const initial = (await change(version(tested.id))).versions[0];
                    await change(version(tested.id), 409);
                    const second = (await change({ ...trial, draft_id: null, revision: 1,
                        input: { ...input, minimum_days: 1, workflow: { instructions: "", team } } })).draft;
                    await change(version(second.id, 1));
                    const latest = (await change({ action: "restore", revision: 2, preset_id: initial.id })).versions[0];
                    assert.equal(latest.minimum_days, 3);
                    assert.deepEqual(latest.workflow, input.workflow);
                    const copy = { action: "copy", revision: 3, preset_id: latest.id, source_run: run.id };
                    await change({ ...copy, preset_id: initial.id }, 409);
                    await change({ ...copy, source_run: randomUUID() }, 404);
                    await change({ ...installation, action: "remove" });
                    await change(copy, 404);
                    await change(installation);
                    await check("Private review reuse requires inspected evidence and never approves sharing", async () => {
                        const privateRun = await call(a, path + "/notice-runs", { ...request, request_id: randomUUID() });
                        const url = path + "/notice-runs/" + privateRun.id;
                        const review = await until("private evidence", async () => {
                            const row = await call(a, url);
                            return row.status === "review" && row;
                        });
                        const candidate = (await call(a, library)).private_sources.find(item => item.id === review.id);
                        assert(candidate && !("checkpoint" in candidate || "input" in candidate));
                        const target = { ...copy, source_run: review.id };
                        const confirmed = { ...target, private_checkpoint: review.checkpoint };
                        await change(target, 409);
                        await change({ ...target, private_checkpoint: "f".repeat(64) }, 409);
                        await call(b, library, confirmed, "POST", [404]);
                        await call(a, route, { action: "save", source_run: review.id, revision: 0, ...config }, "POST", [409]);
                        const result = await change(confirmed);
                        assert.equal(result.copied_to, matterA.id);
                        assert(!result.private_sources.some(item => item.id === review.id));
                        await change(confirmed, 409);
                        const setup = (await call(a, route)).find(row => row.source_run === review.id);
                        assert.equal(setup.state, "draft");
                        assert(setup.private_until);
                        const decide = (action, code, fields = {}) => call(a, route,
                            { source_run: review.id, revision: 1, action, ...fields }, "POST", [code]);
                        await decide("enable", 409);
                        assert.equal((await decide("test", 200)).state, "failed");
                        assert.equal((await call(a, url)).status, "review");
                        assert.equal((await call(a, url)).report_id, null);
                        assert.match(review.id, /^[0-9a-f-]{36}$/);
                        sql(`update public.agent_runs set review_until=now()-interval '1 second' where id='${review.id}'`);
                        await decide("test", 409);
                        await call(a, url + "/decisions", { action: "retry", revision: 1 });
                        await until("private review retried", async () => (await call(a, url)).status === "review");
                        const reset = (await call(a, route)).find(row => row.source_run === review.id);
                        assert.equal(reset.revision, 2);
                        assert.equal(reset.state, "draft");
                        await call(a, url + "/decisions", { action: "cancel", revision: 2 });
                        assert(!(await call(a, route)).some(row => row.source_run === review.id));
                        await decide("test", 404);
                    });
                    assert.equal((await change(copy)).copied_to, matterA.id);
                    await change(copy, 409);
                    const copied = (await call(a, route))[0];
                    assert.equal(copied.state, "draft");
                    assert.equal(copied.preset_revision, 3);
                    assert.deepEqual(copied.workflow, input.workflow);
                    await change({ ...installation, action: "remove" });
                });
                assert.equal((await call(a, route))[0].task, config.task);
                await send("enable", 1, {}, 409);
                assert.equal((await send("test", 1)).state, "failed");
                await send("enable", 1, {}, 409);
                await send("save", 1, { ...config, minimum_days: 1 });
                assert.equal((await send("test", 2)).sample.excess_days, 2);
                await send("save", 2, { ...config, minimum_days: 2 });
                await send("enable", 2, {}, 409);
                await send("enable", 3, {}, 409);
                assert.equal((await send("test", 3)).state, "tested");
                assert.equal((await send("enable", 3)).state, "active");
                const launchRequest = { request_id: randomUUID() };
                const started = await send("run", 3, launchRequest);
                assert.equal((await send("run", 3, launchRequest)).run_id, started.run_id);
                const routeRun = path + "/notice-runs/" + started.run_id;
                const result = await until("private report", async () => {
                    const r = await call(a, routeRun);
                    return r.status === "review" && r;
                });
                assert.equal(result.finding.excess_days, 2);
                assert.equal(result.handoff.critic, team.critic);
                assert.equal(result.handoff.max_passes, 4);
                assert.equal(result.reviewer_instructions, "Confirm the notice address before sharing.");
                assert.doesNotMatch(result.report, /Confirm the notice address/);
                assert.match(result.report, /Change from original .days. · 17/);
                assert.match(result.report, /Findings only/);
                assert.equal(result.report_id, null);
                await send("disable", 3);
                await send("run", 3, { request_id: randomUUID() }, 409);
                await check("A suspended version stops its work until it is resumed, and every change is recorded", async () => {
                    const starter = { action: "install", resource: "contract-notice@1" };
                    const change = (body, code = 200, user = a) => call(user, library, body, "POST", [code]);
                    const versions = (await change(starter)).versions;
                    const [latest, middle, first] = versions;
                    assert.deepEqual(versions.map(v => [v.revision, v.state]), [[3, "released"], [2, "released"], [1, "released"]]);
                    const act = (action, version, extra = {}) => ({ action, preset_id: version.id, ...extra });
                    await change(act("suspend", latest), 400);
                    await change(act("resume", latest), 409);
                    await change(act("suspend", latest, { reason: "Wrong ceiling" }), 404, b);
                    const both = await Promise.all([1, 2].map(() => call(a, library, act("suspend", latest, { reason: "Wrong ceiling" }), "POST", [200, 409])));
                    assert.equal(both.filter(row => row.versions).length, 1);
                    let held = await call(a, routeRun);
                    assert.equal(held.suspended, true);
                    assert.equal(held.status, "review");
                    assert.equal(held.report, null);
                    assert.equal(held.finding, null);
                    assert.equal(held.checkpoint, null);
                    await call(a, routeRun + "/decisions", { action: "save", revision: 1, checkpoint: result.checkpoint }, "POST", [409]);
                    await send("test", 4, {}, 409);
                    await change({ action: "copy", revision: 3, preset_id: latest.id, source_run: run.id }, 409);
                    await change({ action: "restore", revision: 3, preset_id: latest.id }, 409);
                    // The worker checks before it loads evidence, and again before it stores a report.
                    sql(`begin;
                        do $$ declare job uuid; claimed timestamptz := clock_timestamp(); begin
                            insert into public.db_jobs(kind,status,attempts,claimed_at) values('contract.notice','running',1,claimed) returning id into job;
                            update public.agent_runs set status='running',job_id=job where id='${started.run_id}';
                            if public.prepare_notice_run(job,1,claimed,null) is not null then raise exception 'suspended version loaded'; end if;
                            if not exists(select 1 from public.agent_runs where id='${started.run_id}' and status='partial'
                                and events->-1->>'event'='version_suspended') then raise exception 'suspension did not stop the run'; end if;
                        end; $$;
                        rollback;`);
                    await change(act("resume", latest));
                    held = await call(a, routeRun);
                    assert.equal(held.suspended, false);
                    assert.equal(held.checkpoint, result.checkpoint);
                    assert.equal(held.report, result.report);

                    // The same examples for each version, stored once per firm policy.
                    await change({ action: "evaluate", preset_ids: [latest.id] }, 404, b);
                    await change({ action: "evaluate", preset_ids: [randomUUID()] }, 404);
                    const compare = { action: "evaluate", preset_ids: [latest.id, middle.id] };
                    await change(compare);
                    const { evaluations, examples } = await change(compare);
                    assert.equal(evaluations.length, 2);
                    assert.equal(examples.length, 6);
                    const outcomes = id => evaluations.find(row => row.preset_id === id).results.map(row => [row.id, row.status, row.excess, row.delta]);
                    // Minimum 3 with the change from the original, then minimum 1 without it.
                    const strict = latest.workflow.team.critic === "completeness-critic@1" ? "missing_schedule" : "below_minimum";
                    const lenient = middle.workflow.team.critic === "completeness-critic@1" ? "missing_schedule" : "passed";
                    assert.deepEqual(outcomes(latest.id), [["above", "below_minimum", 2, 17], ["one_above", "below_minimum", 1, 16],
                        ["at_limit", "below_minimum", 0, 15], ["within", "below_minimum", 0, 10], ["shorter", "passed", 15, -30], ["no_schedule", strict, 2, 17]]);
                    assert.deepEqual(outcomes(middle.id), [["above", "passed", 2, null], ["one_above", "passed", 1, null],
                        ["at_limit", "below_minimum", 0, null], ["within", "below_minimum", 0, null], ["shorter", "passed", 15, null], ["no_schedule", lenient, 2, null]]);
                    const policy = (await call(a, library)).policy;
                    const stop = await change({ action: "policy", policy_revision: policy.revision, withdrawn: ["notice-change@1"] });
                    assert.deepEqual(stop.evaluations, []);
                    const held2 = (await change(compare)).evaluations;
                    assert.deepEqual(held2.map(row => [row.revision, row.results[0].status]), [[3, "withdrawn"], [2, "passed"]]);
                    await change({ action: "policy", policy_revision: stop.policy.revision, withdrawn: policy.withdrawn });
                    assert.deepEqual((await call(a, library)).versions[0].runs, { started: 1, prepared: 1, rejected: 0 });

                    // Retiring stops new work only. Its settings can still become a new version or draft.
                    await change(act("retire", first, { reason: "Superseded" }));
                    await change(act("resume", first), 409);
                    await change(act("suspend", first, { reason: "Too late" }), 409);
                    const back = await change({ action: "restore", revision: 3, preset_id: first.id });
                    assert.deepEqual(back.versions.map(v => [v.revision, v.state]),
                        [[4, "released"], [3, "released"], [2, "released"], [1, "retired"]]);
                    const cloned = (await change({ action: "clone", revision: 4, preset_id: middle.id })).draft;
                    assert.equal(cloned.name, ("Copy of " + middle.name).slice(0, 80));
                    assert.equal(cloned.result, null);
                    assert.deepEqual(cloned.workflow, middle.workflow);
                    await change({ action: "clone", revision: 4, preset_id: middle.id }, 409);
                    await change({ action: "save", revision: 4, draft_id: cloned.id }, 409);
                    // A faulty version can be stopped while a draft is open.
                    await change(act("suspend", middle, { reason: "Checking terms" }));
                    // Retiring a suspended version keeps its reviews stopped.
                    await change(act("retire", middle));
                    await change(act("resume", middle), 409);
                    const events = (await change({ action: "discard", revision: 4, draft_id: cloned.id })).version_events;
                    assert.deepEqual(events.map(e => [e.event, e.revision, e.reason]), [
                        ["retired", 2, null], ["suspended", 2, "Checking terms"], ["cloned", 2, null], ["rolled_back", 4, null],
                        ["retired", 1, "Superseded"], ["resumed", 3, null], ["suspended", 3, "Wrong ceiling"],
                        ["rolled_back", 3, null], ["released", 2, null], ["released", 1, null]]);
                    assert.equal(events[3].source_revision, 1);
                    assert.equal(events[9].test.status, "passed");
                    assert.deepEqual((await call(a, "/agent-library?workspace=personal")).version_events, []);
                    // Refusals are kept too, but a stranger cannot write to the firm's history.
                    sql(`do $$ begin
                        if (select count(*) from public.audit_events where action='agent.version.denied' and user_id='${a.id}') < 8
                            then raise exception 'missing refusals'; end if;
                        if exists(select 1 from public.audit_events where action='agent.version.denied' and user_id='${b.id}')
                            then raise exception 'outsider recorded'; end if;
                    end; $$;`);
                });
                await check("An administrator decides which setups the firm can use, and withdrawing one stops its work", async () => {
                    const post = (user, body, code = 200) => call(user, library, body, "POST", [code]);
                    const { versions } = await call(a, library);
                    const [newest, latest] = versions;
                    const submit = (version, extra = {}) => ({ action: "submit", preset_id: version.id, summary: "Checks supplier notice periods", ...extra });
                    const decide = (release, decision, extra = {}) => ({ action: "decide", release_id: release.id, decision, ...extra });
                    sql(`insert into public.org_members(org_id,user_id,role) values('${orgA.id}','${b.id}','member')`);
                    await post(b, { action: "install", resource: "contract-notice@1" });
                    await post(a, submit(latest, { summary: "Too short" }), 400);
                    await post(b, submit(latest), 404);
                    await post(a, submit(versions.find(v => v.state === "retired")), 409);
                    let firm = (await post(a, submit(latest))).firm;
                    assert.deepEqual([firm.mine[0].state, firm.mine[0].revision, firm.listings.length], ["submitted", 1, 0]);
                    await post(a, submit(latest), 409);
                    await post(a, submit(newest), 409);

                    // A member can neither see the queue nor decide. An unapproved setup cannot be used.
                    const waiting = firm.reviews[0];
                    assert.deepEqual((await call(b, library)).firm, { listings: [], mine: [], reviews: null });
                    await post(b, decide(waiting, "approve"), 404);
                    await post(b, { action: "cancel_release", release_id: waiting.id }, 404);
                    await post(b, { action: "adopt", revision: 0, release_id: waiting.id }, 409);
                    await post(a, decide(waiting, "reject"), 400);
                    firm = (await post(a, decide(waiting, "reject", { reason: "Explain the limit" }))).firm;
                    assert.deepEqual([firm.mine[0].state, firm.mine[0].reason], ["rejected", "Explain the limit"]);
                    firm = (await post(a, submit(latest))).firm;
                    const [first] = firm.reviews;
                    const both = await Promise.all([1, 2].map(() => call(a, library, decide(first, "approve"), "POST", [200, 409])));
                    assert.equal(both.filter(row => row.firm).length, 1);

                    // A colleague gets the settings as a private version. The author's instructions stay private.
                    const [offer] = (await call(b, library)).firm.listings;
                    assert.deepEqual([offer.revision, offer.author, offer.mine, offer.adopted], [2, a.email, false, null]);
                    await post(a, { action: "adopt", revision: newest.revision, release_id: offer.id }, 404);
                    const adopted = await post(b, { action: "adopt", revision: 0, release_id: offer.id });
                    assert.deepEqual([adopted.versions[0].revision, adopted.versions[0].shared, adopted.versions[0].minimum_days], [1, true, latest.minimum_days]);
                    assert.deepEqual(adopted.versions[0].workflow, { instructions: "", team: latest.workflow.team });
                    assert.doesNotMatch(JSON.stringify(adopted), /Confirm the notice address/);
                    assert.deepEqual(adopted.firm.listings[0].adopted, { version: 1, release: 2 });
                    await post(b, submit(adopted.versions[0]), 409);

                    // A new release is offered as an update. A withdrawn part blocks it.
                    const second = (await post(a, submit(newest))).firm.reviews[0];
                    await post(a, decide(second, "approve"));
                    await post(b, { action: "adopt", revision: 1, release_id: first.id }, 409);
                    const { policy } = await call(a, library);
                    const stop = await post(a, { action: "policy", policy_revision: policy.revision, withdrawn: [second.team.critic] });
                    await post(b, { action: "adopt", revision: 1, release_id: second.id }, 403);
                    await post(a, { action: "policy", policy_revision: stop.policy.revision, withdrawn: policy.withdrawn });
                    const updated = await post(b, { action: "adopt", revision: 1, release_id: second.id });
                    assert.deepEqual(updated.versions.map(v => v.revision), [2, 1]);

                    // Withdrawing the newest release stops its copies and offers the earlier one again.
                    await post(b, { action: "withdraw_release", release_id: second.id, reason: "Wrong limit" }, 404);
                    await post(a, { action: "withdraw_release", release_id: second.id }, 400);
                    await post(a, { action: "withdraw_release", release_id: second.id, reason: "Wrong limit" });
                    const after = await call(b, library);
                    assert.deepEqual(after.versions.map(v => v.state), ["withdrawn", "released"]);
                    assert.equal(after.firm.listings[0].id, first.id);
                    for (const action of ["restore", "clone"])
                        await post(b, { action, revision: 2, preset_id: after.versions[0].id }, 409);

                    // The same rule on a finished review. Its version is pinned to the release to stand in for a colleague's copy.
                    const pin = value => sql(`update public.agent_presets set release_id=${value} where id='${latest.id}'`);
                    pin("'" + first.id + "'");
                    assert.equal((await call(a, routeRun)).release_withdrawn, false);
                    await post(a, { action: "withdraw_release", release_id: first.id, reason: "No longer used" });
                    const held = await call(a, routeRun);
                    assert.deepEqual([held.release_withdrawn, held.report, held.finding, held.checkpoint], [true, null, null, null]);
                    await call(a, routeRun + "/decisions", { action: "save", revision: 1, checkpoint: result.checkpoint }, "POST", [409]);
                    await send("test", 4, {}, 409);
                    assert.equal((await call(a, route)).find(row => row.source_run === run.id).version_state, "withdrawn");
                    sql(`begin;
                        do $$ declare job uuid; claimed timestamptz := clock_timestamp(); begin
                            insert into public.db_jobs(kind,status,attempts,claimed_at) values('contract.notice','running',1,claimed) returning id into job;
                            update public.agent_runs set status='running',job_id=job where id='${started.run_id}';
                            if public.prepare_notice_run(job,1,claimed,null) is not null then raise exception 'withdrawn setup loaded'; end if;
                            if not exists(select 1 from public.agent_runs where id='${started.run_id}' and status='partial'
                                and events->-1->>'event'='release_withdrawn') then raise exception 'withdrawal did not stop the run'; end if;
                        end; $$;
                        rollback;`);
                    pin("null");
                    assert.equal((await call(a, routeRun)).report, result.report);
                    assert.deepEqual((await call(a, "/agent-library?workspace=personal")).firm, null);
                    sql(`delete from public.org_members where org_id='${orgA.id}' and user_id='${b.id}'`);
                    await call(b, library, undefined, "GET", [404]);
                    sql(`do $$ begin if has_table_privilege('service_role','public.agent_releases','SELECT')
                        or has_table_privilege('authenticated','public.agent_releases','INSERT')
                        or has_function_privilege('service_role','public.notice_release_withdrawn(uuid)','EXECUTE')
                        or (select count(*) from public.audit_events where action='org.agent_release.changed' and org_id='${orgA.id}')<>8
                        then raise exception 'shared setups are exposed or unaudited'; end if; end; $$;`);
                });
                await send("test", 4);
                const schedules = "/agent-library/schedules?workspace=" + orgA.id;
                const plan = (body, code = 200, user = a) => call(user, schedules, { source_run: run.id, ...body }, "POST", [code]);
                // Moves the planned time into the past, then lets two workers race for it.
                const due = async ago => {
                    sql(`update public.notice_schedules set next_at=now()-interval '${ago}' where source_run='${run.id}'`);
                    sql("select public.dispatch_notice_schedule(); select public.dispatch_notice_schedule();");
                    const [row] = (await call(a, schedules)).schedules;
                    return { row, last: row.events[0] };
                };
                let scheduledRun;
                await check("A schedule starts one private review through the manual path and stops with a reason", async () => {
                    const timing = { action: "save", revision: 0, frequency: "weekly", day: 1, time: "09:00", time_zone: "America/Toronto" };
                    await plan(timing, 409);
                    await send("enable", 4);
                    assert.deepEqual((await call(a, schedules)).setups.map(row => [row.source_run, row.matter]), [[run.id, matterA.name]]);
                    for (const wrong of [{ time_zone: "Mars/Base" }, { time_zone: "+05:00" }, { time: "9:00" }, { day: 8 }, { frequency: "hourly" }, { actor: b.id }])
                        await plan({ ...timing, ...wrong }, 400);
                    await plan(timing, 404, b);
                    const [saved] = (await plan(timing)).schedules;
                    const local = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
                        .format(new Date(saved.next_at));
                    assert.match(local, /Mon.*09:00/);
                    assert(Date.parse(saved.next_at) > Date.now());
                    await plan(timing, 409);
                    assert.deepEqual((await call(a, schedules)).setups, []);
                    assert.deepEqual((await call(a, "/agent-library/schedules?workspace=personal")).schedules, []);

                    let { row, last } = await due("1 minute");
                    assert.equal(last.event, "started");
                    assert.equal(row.events.filter(event => event.event === "started").length, 1);
                    assert(Date.parse(row.next_at) > Date.now());
                    const scheduled = await until("scheduled review", async () => {
                        const found = await call(a, path + "/notice-runs/" + last.run.id);
                        return found.status === "review" && found;
                    });
                    assert.deepEqual(scheduled.handoff, (await call(a, routeRun)).handoff);
                    assert.equal(scheduled.report_id, null);
                    scheduledRun = scheduled.id;
                    const manual = await call(a, library);
                    assert(manual.pending.some(item => item.id === scheduled.id));
                    // An undecided review holds the next one. A time missed by over an hour starts nothing.
                    ({ last } = await due("2 minutes"));
                    assert.deepEqual([last.event, last.run], ["waiting", null]);
                    await call(a, path + "/notice-runs/" + scheduled.id + "/decisions", { action: "cancel", revision: 1 });
                    ({ last } = await due("2 hours"));
                    assert.deepEqual([last.event, last.run], ["missed", null]);

                    const { policy } = manual;
                    const stop = await call(a, library, { action: "policy", policy_revision: policy.revision, withdrawn: ["notice-report@1"] });
                    ({ row, last } = await due("1 minute"));
                    assert.deepEqual([row.paused, row.next_at, last.event, last.reason, last.run], ["agent_withdrawn", null, "stopped", "agent_withdrawn", null]);
                    assert.equal((await call(a, library)).schedules_stopped, 1);
                    await plan({ action: "resume", revision: row.revision }, 403);
                    await call(a, library, { action: "policy", policy_revision: stop.policy.revision, withdrawn: policy.withdrawn });
                    await plan({ action: "resume", revision: row.revision - 1 }, 409);
                    [row] = (await plan({ action: "resume", revision: row.revision })).schedules;
                    [row] = (await plan({ action: "pause", revision: row.revision })).schedules;
                    assert.equal(row.paused, "owner");
                    assert.equal((await call(a, library)).schedules_stopped, 0);
                    [row] = (await plan({ ...timing, revision: row.revision, frequency: "monthly", day: 28 })).schedules;
                    assert.deepEqual([row.paused, row.frequency, row.day], [null, "monthly", 28]);

                    // An archived Matter, a changed setup and a withdrawn version each stop it at the planned time.
                    const stops = (change, reason) => sql(`begin;
                        update public.notice_schedules set next_at=now()-interval '1 second' where source_run='${run.id}';
                        ${change};
                        select public.dispatch_notice_schedule();
                        do $$ begin if (select paused from public.notice_schedules where source_run='${run.id}') is distinct from '${reason}'
                            then raise exception 'expected ${reason}'; end if; end; $$;
                        rollback;`);
                    stops(`update public.projects set archived_at=now() where id='${matterA.id}'`, "access");
                    stops(`update public.notice_agents set state='draft',revision=5 where source_run='${run.id}'`, "setup_changed");
                    stops(`update public.agent_presets set suspended_at=now() where id=(select preset_id from public.agent_preset_copies where source_run='${run.id}')`, "version_unavailable");
                    // Clocks that skip 02:30 run it at 03:30. Clocks that repeat 01:30 run it once.
                    sql(`do $$ begin
                        if public.next_notice_schedule('daily','02:30',null,'America/Toronto','2027-03-13 12:00-05')<>'2027-03-14 03:30-04'
                            or public.next_notice_schedule('daily','01:30',null,'America/Toronto','2027-11-06 12:00-04')<>'2027-11-07 01:30-05'
                            or public.next_notice_schedule('daily','01:30',null,'America/Toronto','2027-11-07 01:30-05')<>'2027-11-08 01:30-05'
                            or public.next_notice_schedule('daily','09:00',null,'America/Toronto','2027-03-13 09:00-05')<>'2027-03-14 09:00-04'
                            then raise exception 'clock change'; end if;
                        if has_table_privilege('service_role','public.notice_schedules','SELECT') or has_table_privilege('authenticated','public.notice_schedule_events','SELECT')
                            or has_function_privilege('authenticated','public.dispatch_notice_schedule()','EXECUTE')
                            or has_function_privilege('authenticated','public.notice_schedules(uuid,uuid,jsonb)','EXECUTE')
                            then raise exception 'schedules are exposed'; end if;
                    end; $$;`);
                });
                await call(a, "/playbooks/" + book.id, { content: { name: bookName, rules: [] } }, "PUT");
                await send("run", 4, { request_id: randomUUID() }, 409);
                await check("Changed evidence stops a schedule, and deleting it keeps its reviews", async () => {
                    const { row } = await due("1 minute");
                    assert.equal(row.paused, "evidence_changed");
                    await plan({ action: "resume", revision: row.revision }, 409);
                    assert.deepEqual((await plan({ action: "delete", revision: row.revision })).schedules, []);
                    assert.equal((await call(a, path + "/notice-runs/" + scheduledRun)).status, "cancelled");
                });
                const version = (await call(a, route)).find(row => row.source_run === run.id).preset_revision;
                const used = (await call(a, library)).versions.find(row => row.revision === version);
                await call(a, library, { action: "retire", preset_id: used.id });
                assert.equal((await send("run", 4, { request_id: randomUUID() }, 409)).code, "version_unavailable");
                assert.equal((await call(a, route)).find(row => row.source_run === run.id).version_state, "retired");
            });
            return;
        }
        await call(a, detail + "/decisions", { action: "cancel", revision: pending.revision });
        assert.deepEqual((await call(a, inbox + "?view=approvals")).items, []);
        const history = (await call(a, inbox)).items;
        assert.equal(history[0].status, "cancelled");
        assert.deepEqual((await call(a, inbox + "?before=" + run.id)).items, history.slice(1));
    });
    return { agreement, amendment, bookId: book.id, title };
};
