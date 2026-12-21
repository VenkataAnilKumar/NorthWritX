const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

exports.prepareAgents = async function ({ a, b, orgA, matterA, otherMatter, call, check, rest, docx, upload, until }) {
    const drafts = "/projects/" + matterA.id + "/work-products";
    const inbox = drafts + "/agent-runs";
    const agreement = "The notice period is 30 days.";
    const amendment = "Executed amendment: replace the original notice clause with 47 days.";
    const title = "Synthetic supply agreement";
    const bookName = "Supplier renewal policy";
    let origin, book;
    await check("Agent list isolates private histories and rejects supplied identity", async () => {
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
        await call(a, detail + "/decisions", { action: "cancel", revision: pending.revision });
        assert.deepEqual((await call(a, inbox + "?view=approvals")).items, []);
        const history = (await call(a, inbox)).items;
        assert.equal(history[0].status, "cancelled");
        assert.deepEqual((await call(a, inbox + "?before=" + run.id)).items, history.slice(1));
    });
    return { agreement, amendment, bookId: book.id, title };
};
