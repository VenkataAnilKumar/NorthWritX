const assert = require("node:assert/strict");
const { createCipheriv, createHash, randomBytes, randomUUID, scryptSync } = require("node:crypto");

/** An encrypted connection row, as the OAuth callback would store it. The token is only good for the stand-in. */
exports.connectDrive = function ({ sql, secret, user, org, account, scope = "https://www.googleapis.com/auth/drive.file" }) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", scryptSync(secret, "northwrit-user-mcp-v1", 32), iv);
    const token = Buffer.concat([cipher.update("stand-in-token"), cipher.final()]).toString("base64");
    const grant = randomUUID();
    const orgId = org ? `'${org}'` : "null";
    sql(`delete from public.user_google_drive_tokens where user_id='${user}' and org_id is not distinct from ${orgId};
        insert into public.user_google_drive_tokens(user_id,org_id,encrypted_access_token,access_token_iv,access_token_tag,scope,expires_at,grant_id,account_email)
        values('${user}',${orgId},'${token}','${iv.toString("base64")}','${cipher.getAuthTag().toString("base64")}','${scope}',now()+interval '3 hours','${grant}','${account}')`);
    return grant;
};

/** Saves notice reports by one person, which another approves. Returns a maker of approved reports. */
exports.prepareReports = async function ({ a, b, orgA, matterA, call, rest, docx, upload, until, sql }) {
    sql(`insert into public.org_members(org_id,user_id,role) values('${orgA.id}','${b.id}','member') on conflict do nothing`);
    await call(a, `/projects/${matterA.id}/access`, { email: b.email, role: "editor" });
    const drafts = `/projects/${matterA.id}/work-products`;
    await call(a, drafts + "/reviewer", { email: b.email });
    const [original, amended] = ["The notice period is 30 days.", "Executed amendment: replace the original notice clause with 47 days."];
    const sources = [];
    for (const [name, text] of [["Agreement", original], ["Amendment", amended]]) {
        const { file } = await upload(a, name + ".docx", await docx(text), { scope: "project", project_id: matterA.id });
        const item = await call(a, "/single-documents/" + file.result.id);
        await until("indexed " + name, async () => (await rest("/rpc/read_document_text", {
            p_user_id: a.id, p_user_email: a.email, p_document_id: item.id, p_version_id: item.current_version_id,
        }))?.status === "ready");
        sources.push({ document_id: item.id, version_id: item.current_version_id, content_sha256: item.content_sha256 });
    }
    const book = await call(a, "/playbooks", { name: "Supplier renewal policy", workspace: orgA.id });
    const rules = days => call(a, "/playbooks/" + book.id, { content: { name: "Supplier renewal policy", rules: [{ id: "notice", name: "Notice",
        concept: "Notice period ceiling", standard: { name: "Standard", criteria: `The notice period must not exceed ${days} days.` } }] } }, "PUT");
    await rules(45);
    const submit = async (product, version) => {
        const path = `${drafts}/${product}/versions/${version}/review`;
        const move = (who, action, event) => call(who, path, { action, expected_event_id: event, request_id: randomUUID() });
        const { review } = await move(a, "submit", null);
        return (await move(b, "approve", review.event_id)).review.event_id;
    };
    const report = async title => {
        const origin = await call(a, drafts, { request_id: randomUUID(), expected_version_id: null, title,
            body: "Review notice.", scope: "Supplier renewal", assumptions: "Synthetic test", sources });
        const path = `${drafts}/${origin.work_product.id}/versions/${origin.version.id}/notice-review`;
        const input = { playbook_id: book.id, rule_id: "notice", original: { source_index: 0, excerpt: original }, amendment: { source_index: 1, excerpt: amended } };
        const { preview_sha256 } = await call(a, path, input);
        const { saved } = await call(a, path, { ...input, save: { request_id: randomUUID(), preview_sha256 } });
        return { product: saved.work_product.id, version: saved.version.id,
            approval: await submit(saved.work_product.id, saved.version.id) };
    };
    return { report, rules, submit, drafts };
};

exports.verifyReportFilings = async function (context) {
    const { a, b, orgA, matterA, call, check, until, sql, drive, secret, startWorker, killWorker } = context;
    const { report, rules, drafts } = await exports.prepareReports(context);
    const path = "/report-filings?workspace=" + orgA.id, folders = path.replace("?", "/folders?");
    const list = (who = b) => call(who, path);
    const row = async version => (await list()).reports.find(item => item.version_id === version);
    const act = (body, code = 200, who = b) => call(who, path, body, "POST", [code]);
    const prepare = (item, folder, code = 200, who = b) => act({ action: "prepare", version_id: item.version, approval_id: item.approval, folder }, code, who);
    const decide = (action, filing, code = 200, who = b) => act({ action, filing_id: filing.id, checkpoint: filing.checkpoint }, code, who);
    const reviewed = async (item, folder = { name: "Filed reports" }) => { await prepare(item, folder); return (await row(item.version)).filing; };
    const settled = async item => until("filing settled", async () => {
        const { filing } = await row(item.version);
        return !["queued", "dispatching"].includes(filing.state) && filing;
    });
    const uploads = () => drive.requests.filter(request => request.startsWith("POST /upload")).length;
    const allow = async (enabled, who = a) => act({ action: "policy", enabled, revision: (await list(who)).policy.revision }, 200, who);
    const connect = (account = drive.account) => exports.connectDrive({ sql, secret, user: b.id, org: orgA.id, account });
    const first = await report("Supplier notice review");

    await check("Google Drive filing is off until an administrator allows it, and connecting alone sends nothing", async () => {
        connect();
        const { policy, connection, reports } = await list();
        assert.deepEqual([policy.enabled, policy.can_manage, connection.state, connection.account], [false, false, "ready", drive.account]);
        assert.deepEqual(reports.map(item => [item.version_id, item.ready, item.filing]), [[first.version, true, null]]);
        await call(b, folders, undefined, "GET", [403]);
        await prepare(first, { name: "Filed reports" }, 403);
        await act({ action: "policy", enabled: true, revision: 0 }, 404);
        assert.deepEqual(drive.requests, []);
        assert.equal((await allow(true)).policy.enabled, true);
        await act({ action: "policy", enabled: false, revision: 0 }, 409, a);
        assert.deepEqual(drive.requests, []);
        // The author and strangers see no report to file. A supplied identity is refused.
        assert.deepEqual((await list(a)).reports, []);
        await prepare(first, { name: "Filed reports" }, 409, a);
        await act({ action: "prepare", version_id: first.version, approval_id: first.approval, folder: { name: "x" }, actor: a.id }, 400);
        assert.deepEqual((await call(b, "/report-filings?workspace=personal")).reports, []);
        await call(b, "/report-filings", undefined, "GET", [400]);
    });

    await check("The reviewer sees the exact file, account, folder and people before one copy is filed", async () => {
        const shared = drive.addFolder("Client file", { shared: true, permissions: [{ type: "user", role: "owner", emailAddress: drive.account },
            { type: "user", role: "reader", emailAddress: "client@example.test" }] });
        const open = drive.addFolder("Public", { shared: true, permissions: [{ type: "anyone", role: "reader" }] });
        const listed = (await call(b, folders)).folders;
        assert.deepEqual(listed.map(item => [item.id, item.unavailable, item.people]), [[shared, undefined, ["client@example.test (can view)"]], [open, "link", []]]);
        await prepare(first, { id: open }, 409);
        const filing = await reviewed(first, { id: shared });
        assert.deepEqual([filing.state, filing.destination.folder.people, filing.destination.account],
            ["review", ["client@example.test (can view)"], drive.account]);
        assert(!("evidence_sha256" in filing.destination) && !("content" in filing));
        assert.equal(uploads(), 0);
        await decide("approve", { ...filing, checkpoint: "0".repeat(64) }, 409);
        await decide("approve", filing, 404, a);
        await Promise.all([decide("approve", filing), decide("approve", filing)]);
        const filed = await settled(first);
        assert.equal(filed.state, "filed");
        assert.equal(filed.receipt.sha256, filing.file_sha256);
        assert.equal(drive.reports().length, 1);
        const [copy] = drive.reports();
        assert.deepEqual([copy.parents, copy.name, createHash("sha256").update(copy.content).digest("hex")], [[shared], filing.destination.filename, filing.file_sha256]);
        // The same release record a download leaves, and no leftover copy of the file.
        sql(`do $$ begin if (select count(*) from public.work_product_approved_exports where file_sha256='${filing.file_sha256}' and exported_by='${b.id}')<>1
            or (select content from public.report_filings where version_id='${first.version}') is not null
            or (select count(*) from public.audit_events where action='report.filing.approved' and org_id='${orgA.id}')<1
            then raise exception 'release not recorded'; end if; end; $$;`);
        await prepare(first, { name: "Again" }, 409);
        await decide("approve", filing);
        assert.equal(uploads(), 1);
    });

    await check("Approval stops working after an edit, a changed folder, a new connection, lost access or a withdrawal", async () => {
        const blocked = async (item, change, restore, reason, state = "blocked") => {
            const folder = drive.addFolder("Folder for " + reason);
            const before = uploads();
            const filing = await reviewed(item, { id: folder });
            // Hold the queue, so the change lands after approval and before sending.
            await killWorker();
            await decide("approve", filing);
            await change(folder);
            await startWorker();
            await until(reason, async () => /^\s*1\s*$/m.test(sql(`select count(*) from public.report_filings where version_id='${item.version}' and state='${state}' and reason='${reason}' and content is null`)));
            assert.equal(uploads(), before);
            await restore?.();
        };
        const item = await report("Report under change");
        await blocked(item, folder => Object.assign(drive.files.get(folder), { shared: true, permissions: [{ type: "user", role: "reader", emailAddress: "new@example.test" }] }), null, "folder_changed");
        await blocked(item, () => connect(), null, "connection_changed");
        await blocked(item, () => allow(false), () => allow(true), "app_off");
        await blocked(item, () => sql(`delete from public.user_google_drive_tokens where user_id='${b.id}'`), () => connect(), "connection_changed");
        await blocked(item, () => call(a, `/projects/${matterA.id}/access`, { email: b.email, role: "viewer" }),
            () => call(a, `/projects/${matterA.id}/access`, { email: b.email, role: "editor" }), "report_changed");
        const edited = await report("Report edited after approval");
        await blocked(edited, () => rules(46), () => rules(45), "report_changed");
        // The approval itself ended with the evidence, so restoring the rule does not bring it back.
        assert.equal((await row(edited.version)).ready, false);
        await prepare(edited, { name: "Filed reports" }, 409);

        const waiting = await report("Report left waiting");
        let filing = await reviewed(waiting);
        sql(`update public.report_filings set expires_at=now()-interval '1 second' where id='${filing.id}'`);
        await decide("approve", filing, 409);
        assert.equal((await row(waiting.version)).filing.state, "expired");
        filing = await reviewed(waiting);
        await decide("cancel", filing);
        assert.equal((await row(waiting.version)).filing.state, "cancelled");
        await decide("approve", filing, 409);
        filing = await reviewed(waiting);
        // A stored file that differs from its approved hash is never sent.
        sql(`update public.report_filings set file_sha256='${"0".repeat(64)}' where id='${filing.id}'`);
        await decide("approve", filing, 409);
        assert.equal(uploads(), 1);
    });

    await check("A lost answer is looked up, never blindly resent, and still leaves one copy", async () => {
        let earlier = 0;
        const next = title => { earlier = drive.reports().length; return report(title); };
        const copies = () => drive.reports().length - earlier;
        const stored = await next("Report with a lost answer");
        let filing = await reviewed(stored);
        drive.next = "lost_after";
        await decide("approve", filing);
        assert.equal((await settled(stored)).state, "filed");
        assert.equal(copies(), 1);

        const dropped = await next("Report that never arrived");
        filing = await reviewed(dropped);
        const before = uploads();
        drive.next = "lost_before";
        await decide("approve", filing);
        let state = await settled(dropped);
        assert.deepEqual([state.state, state.reason], ["partial", "unknown"]);
        await prepare(dropped, { name: "Another folder" }, 409);
        await decide("renew", state, 409);
        await decide("check", state);
        state = await settled(dropped);
        assert.deepEqual([state.state, state.reason], ["partial", "missing"]);
        assert.equal(uploads(), before + 1);
        // Reconnecting to another account cannot be used to look or resend. The same account can.
        connect("someone.else@example.test");
        await decide("renew", state, 409);
        connect();
        await decide("renew", state);
        state = (await row(dropped.version)).filing;
        assert.deepEqual([state.state, state.resend, state.file_sha256], ["review", true, filing.file_sha256]);
        await decide("approve", state);
        assert.equal((await settled(dropped)).state, "filed");
        assert.equal(copies(), 1);

        const crashed = await next("Report during a crash");
        filing = await reviewed(crashed);
        drive.next = "hold_after";
        await decide("approve", filing);
        await until("upload held", async () => copies() === 1);
        await killWorker();
        sql("update public.db_jobs set claimed_at=now()-interval '11 minutes' where kind='report.file' and status='running'");
        await startWorker();
        assert.equal((await settled(crashed)).state, "filed");
        assert.equal(copies(), 1);

        const refused = await next("Report Drive refused");
        filing = await reviewed(refused);
        drive.next = "refused";
        await decide("approve", filing);
        state = await settled(refused);
        assert.deepEqual([state.state, state.reason], ["blocked", "rejected"]);
        await decide("approve", await reviewed(refused));
        assert.equal((await settled(refused)).state, "filed");
        assert.equal(copies(), 1);
    });

    await check("Tokens, files and filing tables stay on the server", async () => {
        const text = JSON.stringify(await list());
        for (const hidden of ["stand-in-token", "encrypted", "grant_id", "content"])
            assert(!text.includes(`"${hidden}`), hidden + " exposed");
        sql(`do $$ begin if has_table_privilege('service_role','public.report_filings','SELECT') or has_table_privilege('authenticated','public.report_filings','SELECT')
            or has_table_privilege('service_role','public.app_policies','INSERT') or has_function_privilege('authenticated','public.report_filings(uuid,uuid,jsonb)','EXECUTE')
            or has_function_privilege('service_role','public.filing_report_current(uuid,uuid,uuid,uuid,text,text)','EXECUTE')
            or has_function_privilege('authenticated','public.report_filing_step(uuid,integer,timestamptz,text,jsonb)','EXECUTE')
            or (select count(*) from public.report_filings where state in ('filed','blocked','cancelled','expired') and content is not null)>0
            then raise exception 'filings are exposed'; end if; end; $$;`);
        sql(`delete from public.org_members where org_id='${orgA.id}' and user_id='${b.id}'`);
        await call(b, path, undefined, "GET", [404]);
    });
};
