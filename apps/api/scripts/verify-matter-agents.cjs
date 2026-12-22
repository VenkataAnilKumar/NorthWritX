const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

exports.prepareAgents = async function ({ a, b, orgA, matterA, otherMatter, call, check, rest, docx, upload, until, builderOnly, libraryBrowser }) {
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
        for (const [name, text] of [["Agreement", agreement], ["Amendment", amendment]]) {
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
        const run = await call(a, path + "/notice-runs", { scope, preview_sha256: preview.preview_sha256,
            request_id: randomUUID(), intake: { goal: "check_notice_ceiling", output: "private_report",
                project_id: matterA.id, product_id: origin.work_product.id, version_id: origin.version.id,
                rule_sha256: preview.rule.snapshot_sha256, original_version_id: sources[0].version_id,
                amendment_version_id: sources[1].version_id } });
        const pending = await until("approval in Agents", async () =>
            (await call(a, inbox + "?view=approvals")).items.find(item => item.id === run.id), 30000);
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
                    const save = { action: "save", revision: 0, name: config.task, minimum_days: 3 };
                    const initial = (await change(save)).versions[0];
                    await change(save, 409);
                    await change({ ...save, revision: 1, minimum_days: 1 });
                    const latest = (await change({ action: "restore", revision: 2, preset_id: initial.id })).versions[0];
                    assert.equal(latest.minimum_days, 3);
                    const copy = { action: "copy", revision: 3, preset_id: latest.id, source_run: run.id };
                    await change({ ...copy, preset_id: initial.id }, 409);
                    await change({ ...copy, source_run: randomUUID() }, 404);
                    await change({ ...installation, action: "remove" });
                    await change(copy, 404);
                    await change(installation);
                    assert.equal((await change(copy)).copied_to, matterA.id);
                    await change(copy, 409);
                    assert.equal((await call(a, route))[0].state, "draft");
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
                const request = { request_id: randomUUID() };
                const started = await send("run", 3, request);
                assert.equal((await send("run", 3, request)).run_id, started.run_id);
                const routeRun = path + "/notice-runs/" + started.run_id;
                const result = await until("private report", async () => {
                    const r = await call(a, routeRun);
                    return r.status === "review" && r;
                });
                assert.equal(result.finding.excess_days, 2);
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
