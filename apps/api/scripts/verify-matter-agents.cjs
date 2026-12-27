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
                await send("test", 4);
                await send("enable", 4);
                await call(a, "/playbooks/" + book.id, { content: { name: bookName, rules: [] } }, "PUT");
                await send("run", 4, { request_id: randomUUID() }, 409);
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
