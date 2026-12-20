// Connected acceptance: every response comes from disposable real services.
// Provision only through apps/api/scripts/verify-source-journey.cjs --acceptance.
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import JSZip from "../../../apps/api/node_modules/jszip";

test("connected matter source draft export and two-user revocation", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const fixture = JSON.parse(await fs.readFile(process.env.NORTHWRIT_ACCEPTANCE_MANIFEST!, "utf8")) as {
        matterId: string; foreignMatterId: string; foreignSourceId: string; sourceFile: string; amendmentId: string; playbookId?: string;
        owner: { email: string; password: string }; viewer: { email: string; password: string };
        reviewer?: { email: string; password: string };
        retainReviewArtifacts?: boolean;
    };
    // APIRequestContext shares these cookies but does not add a browser Origin.
    // Use the actual web origin so negative writes exercise content permissions.
    const ownerContext = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    const viewerContext = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    const owner = await ownerContext.newPage(), viewer = await viewerContext.newPage();
    owner.setDefaultTimeout(15_000); viewer.setDefaultTimeout(15_000);
    owner.setDefaultNavigationTimeout(45_000); viewer.setDefaultNavigationTimeout(45_000);
    const pageErrors: string[] = [];
    let downloadCount = 0;
    let approvedBytes: Buffer | undefined;
    let contract: unknown;
    for (const page of [owner, viewer]) page.on("pageerror", error => pageErrors.push(error.message));
    async function signIn(page: Page, account: { email: string; password: string }) {
        const sessionCheck = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/session");
        await page.goto("/login", { waitUntil: "domcontentloaded" });
        await sessionCheck;
        await page.locator("#email").fill(account.email);
        await page.locator("#password").fill(account.password);
        await page.locator('button[type="submit"]').click();
        await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
        const session = await page.request.get("/api/auth/session");
        expect(session.status()).toBe(200);
    }
    async function downloadXml(page: Page, name: string, expectedName = /draft.*\.docx$/) {
        const pending = page.waitForEvent("download");
        await page.getByRole("button", { name, exact: true }).click();
        const download = await pending;
        expect(download.suggestedFilename()).toMatch(expectedName);
        const localDownload = testInfo.outputPath(`revision-${++downloadCount}.docx`);
        await download.saveAs(localDownload);
        const bytes = await fs.readFile(localDownload);
        if (fixture.retainReviewArtifacts && name === "Export approved DOCX") approvedBytes = bytes;
        const zip = await JSZip.loadAsync(bytes);
        return zip.file("word/document.xml")!.async("string");
    }
    try {
        const platform = await owner.evaluate(() => navigator.platform);
        const browserPlatform = /^Win/i.test(platform) ? "windows" : /^Mac/i.test(platform) ? "macos" : /^Linux/i.test(platform) ? "linux" : "unknown";
        if (process.env.NORTHWRIT_EXPECT_BROWSER_PLATFORM) {
            expect(browserPlatform).toBe(process.env.NORTHWRIT_EXPECT_BROWSER_PLATFORM);
        }
        await signIn(owner, fixture.owner);
        console.log("STEP owner signed in");
        await owner.goto(`/projects/${fixture.matterId}/overview`, { waitUntil: "domcontentloaded" });
        await expect(owner.getByRole("region", { name: "Matter overview" })).toBeVisible();
        await owner.getByRole("button", { name: "Documents", exact: true }).click();
        await owner.getByRole("button", { name: "Upload", exact: true }).filter({ visible: true }).first().click();
        const picker = owner.waitForEvent("filechooser");
        await owner.getByRole("menuitem", { name: "Upload Documents", exact: true }).click();
        await (await picker).setFiles(fixture.sourceFile);
        let source: { id: string; current_version_id: string; content_sha256: string; status: string };
        await expect.poll(async () => {
            const response = await owner.request.get(`/api/projects/${fixture.matterId}`);
            expect(response.status()).toBe(200);
            const project = await response.json();
            source = project.documents.find((doc: { filename: string }) => doc.filename === "Connected-Source.docx");
            return source?.status;
        }, { timeout: 120_000, intervals: [500, 1000] }).toBe("ready");
        console.log("STEP UI source upload processed");
        expect(source!.content_sha256).toMatch(/^[a-f0-9]{64}$/);
        await owner.getByRole("button", { name: "Drafts", exact: true }).click();
        await owner.getByRole("button", { name: "New draft", exact: true }).click();
        await owner.getByLabel("Draft title", { exact: true }).fill("Connected advice");
        const insuranceClaim = "The contract requires at least $2 million in insurance coverage.";
        await owner.getByLabel("Draft text", { exact: true }).fill(`Original connected advice based on the synthetic contract. ${insuranceClaim}`);
        await owner.getByLabel("Scope", { exact: true }).fill("Ontario synthetic contract");
        await owner.getByLabel("Assumptions", { exact: true }).fill("Synthetic facts only");
        await owner.getByRole("button", { name: "Refresh source list", exact: true }).click();
        await expect(owner.getByRole("option", { name: /Connected-Source.docx/ })).toBeEnabled();
        await owner.getByLabel("Add matter document", { exact: true }).selectOption(source!.id);
        console.log("STEP exact source selected");
        await owner.getByLabel("Source 1 locator", { exact: true }).fill("Opening paragraph");
        const savedResponse = owner.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/projects/${fixture.matterId}/work-products`));
        await owner.getByRole("button", { name: "Save revision", exact: true }).click();
        const saved = await (await savedResponse).json();
        console.log("STEP first draft saved");
        await expect(owner.getByRole("heading", { name: "Revision 1 · Current when loaded", exact: true })).toBeVisible();
        expect(saved.version.sources[0]).toMatchObject({ document_id: source!.id, version_id: source!.current_version_id, content_sha256: source!.content_sha256 });
        const citeCheck = owner.getByRole("region", { name: "Contract CiteCheck" });
        await citeCheck.getByRole("button", { name: "Review contract claims" }).click();
        await citeCheck.getByLabel("Claim from the saved draft").fill(insuranceClaim);
        await citeCheck.getByLabel("Pinned source").selectOption("missing");
        await citeCheck.getByLabel("Assessment rationale").fill("The agreement references the schedule, which is absent.");
        const recordMissing = citeCheck.getByRole("button", { name: "Save contract assessment" });
        await expect(recordMissing).toBeDisabled();
        await citeCheck.getByLabel("Missing source name").fill("Insurance Schedule");
        await recordMissing.click();
        await expect(citeCheck.getByText("Evidence unavailable · Insurance Schedule", { exact: true })).toBeVisible();
        await expect(citeCheck.getByRole("option", { name: /Connected-Source.docx/ })).toBeEnabled();
        const amendmentClaim = "The amendment requires 47 days’ notice.";
        await owner.getByLabel("Draft text", { exact: true }).fill(`Revised connected advice. ${amendmentClaim}`);
        await owner.getByRole("button", { name: "Remove source 1", exact: true }).click();
        await owner.getByLabel("Add matter document", { exact: true }).selectOption(fixture.amendmentId);
        await owner.getByLabel("Source 1 locator", { exact: true }).fill("Revised source location");
        await owner.getByRole("button", { name: "Save revision", exact: true }).click();
        await expect(owner.getByRole("heading", { name: "Revision 2 · Current when loaded", exact: true })).toBeVisible();
        await citeCheck.getByRole("button", { name: "Review contract claims" }).click();
        await citeCheck.getByLabel("Claim from the saved draft").fill(amendmentClaim);
        await citeCheck.getByLabel("Pinned source").selectOption("0");
        const excerpt = "replace the original notice clause with 47 days.";
        await citeCheck.getByLabel("Exact passage from the source").fill(excerpt);
        await citeCheck.getByLabel("Claim assessment").selectOption("verified");
        await citeCheck.getByLabel("Assessment rationale").fill("I checked the executed amendment against the draft finding.");
        await citeCheck.getByRole("button", { name: "Save contract assessment" }).click();
        await expect(citeCheck.getByText("Verified · Current revision", { exact: true })).toBeVisible();
        await expect(citeCheck.locator("blockquote")).toHaveText(excerpt);
        const review = owner.getByRole("region", { name: "Source replacements" });
        await review.getByRole("button", { name: "Review source replacements" }).click();
        await expect(review.getByText("No source replacements recorded for this revision.")).toBeVisible();
        await review.getByLabel("Previous source", { exact: true }).selectOption("0");
        await review.getByLabel("Replacement source", { exact: true }).selectOption("0");
        const reason = "The executed amendment replaces the 30-day notice term with 47 days.";
        await review.getByRole("textbox", { name: "Why does the new source supersede the earlier one?" }).fill(reason);
        await review.getByRole("button", { name: "Record source replacement" }).click();
        await expect(review.getByText(reason, { exact: true })).toBeVisible();
        await review.getByRole("button", { name: "Hide source replacements" }).click();
        await owner.getByLabel("Compare with revision", { exact: true }).selectOption({ label: "Revision 1" });
        const comparison = owner.getByRole("region", { name: "Revision comparison" });
        await expect(comparison.getByRole("heading", { name: "Revision 1 to revision 2" })).toBeVisible();
        await expect(comparison.locator("del").filter({ hasText: "Original" })).toBeVisible();
        await expect(comparison.locator("ins").filter({ hasText: "Revised" })).toBeVisible();
        await expect(comparison.getByText(/Opening paragraph/)).toBeVisible();
        await expect(comparison.getByText(/Revised source location/)).toBeVisible();
        await owner.getByRole("region", { name: "Revision history", exact: true }).getByRole("button", { name: /^Revision 1 ·/ }).click();
        await expect(owner.getByLabel("Draft text", { exact: true })).toHaveAttribute("readonly", "");
        await owner.getByRole("button", { name: "Restore as new revision", exact: true }).click();
        await expect(owner.getByRole("heading", { name: "Revision 3 · Current when loaded", exact: true })).toBeVisible();
        await owner.getByRole("region", { name: "Revision history", exact: true }).getByRole("button", { name: /^Revision 2 ·/ }).click();
        await expect(owner.getByRole("heading", { name: "Revision 2 · Historical", exact: true })).toBeVisible();
        await citeCheck.getByRole("button", { name: "Review contract claims" }).click();
        await expect(citeCheck.getByText(/Verified · Historical revision/)).toBeVisible();
        await expect(citeCheck.getByRole("button", { name: "Save contract assessment" })).toHaveCount(0);
        await review.getByRole("button", { name: "Review source replacements" }).click();
        await expect(review.getByText(reason, { exact: true })).toBeVisible();
        await expect(review.getByRole("button", { name: "Record source replacement" })).toHaveCount(0);
        await owner.getByRole("region", { name: "Revision history", exact: true }).getByRole("button", { name: /^Revision 3 ·/ }).click();
        const xml = await downloadXml(owner, "Export revision 3 DOCX");
        console.log("STEP immutable history restore and DOCX download passed");
        for (const marker of ["DRAFT — NOT APPROVED", "Original connected advice", "Ontario synthetic contract", "Synthetic facts only", source!.current_version_id, source!.content_sha256, "Opening paragraph"]) expect(xml).toContain(marker);
        expect(xml).not.toContain("Revised connected advice.");
        const base = `/api/projects/${fixture.matterId}/work-products/${saved.work_product.id}`;
        expect((await owner.request.get(`/api/projects/${fixture.foreignMatterId}`)).status()).toBe(404);
        const foreignDocumentResponse = await owner.request.get(`/api/single-documents/${fixture.foreignSourceId}`);
        expect(foreignDocumentResponse.status()).toBe(200);
        const foreignDocument = await foreignDocumentResponse.json();
        expect(foreignDocument.project_id).not.toBe(fixture.matterId);
        const foreign = await owner.request.post(`/api/projects/${fixture.matterId}/work-products`, { data: { request_id: crypto.randomUUID(), expected_version_id: null, title: "Rejected foreign source", body: "Never save", scope: "", assumptions: "", sources: [{ document_id: fixture.foreignSourceId, version_id: foreignDocument.current_version_id, content_sha256: foreignDocument.content_sha256 }] } });
        expect(foreign.status()).toBe(409);
        let noticeReportPath: string | undefined;
        if (fixture.playbookId) {
            const reviewStarted = performance.now();
            await owner.getByRole("button", { name: "New draft", exact: true }).click();
            await owner.getByLabel("Draft title", { exact: true }).fill("Supplier notice review inputs");
            await owner.getByLabel("Draft text", { exact: true }).fill("Review the original notice requirement and the governing amendment.");
            await owner.getByLabel("Add matter document", { exact: true }).selectOption(source!.id);
            await owner.getByLabel("Add matter document", { exact: true }).selectOption(fixture.amendmentId);
            await owner.getByRole("button", { name: "Save revision", exact: true }).click();
            const notice = owner.getByRole("region", { name: "Contract Intelligence", exact: true });
            await expect(notice).toBeVisible();
            await owner.getByRole("button", { name: "Conversations", exact: true }).click();
            await owner.getByRole("link", { name: "Contract Intake & Review" }).click();
            const plan = owner.getByRole("region", { name: "Contract intake plan" });
            await expect(plan).toContainText("Choose a saved draft");
            await owner.getByRole("button", { name: /^Supplier notice review inputs/ }).click();
            await expect(plan).toContainText("Supplier notice review inputs · Revision 1");
            await notice.getByRole("button", { name: "Review contract notice", exact: true }).click();
            await notice.getByLabel("Playbook", { exact: true }).selectOption(fixture.playbookId);
            await notice.getByLabel("Notice rule", { exact: true }).selectOption("notice-ceiling");
            await notice.getByLabel("Original agreement", { exact: true }).selectOption("0");
            await notice.getByLabel("Operative amendment", { exact: true }).selectOption("1");
            await notice.getByLabel("Original notice sentence", { exact: true }).fill("The notice period is 30 days.");
            const amendmentQuote = "Executed amendment: replace the original notice clause with 47 days.";
            await notice.getByLabel("Operative notice sentence", { exact: true }).fill(amendmentQuote);
            await notice.getByLabel("Missing schedule named in the agreement (optional)", { exact: true }).fill("Insurance Schedule");
            const auditQuote = "The customer may audit the supplier once per calendar year.";
            await notice.getByLabel("Audit rights passage for counsel (optional)", { exact: true }).fill(auditQuote);
            const previewResponse = owner.waitForResponse(response => response.url().endsWith("/notice-review"));
            await notice.getByRole("button", { name: "Preview notice finding", exact: true }).click();
            const preview = await previewResponse;
            expect(preview.status()).toBe(200);
            const previewData = preview.request().postDataJSON();
            const finding = await preview.json();
            const path = new URL(preview.url()).pathname;
            expect(finding).toMatchObject({
                original: { days: 30, source: { version_id: source!.current_version_id } },
                amendment: { days: 47, excerpt: amendmentQuote }, rule: { ceiling_days: 45 },
                excess_days: 2, proposed_wording: amendmentQuote.replace("47", "45"),
                missing_schedule: "Insurance Schedule", audit_excerpt: auditQuote,
            });
            await expect(notice.getByText("Operative notice period exceeds the ceiling by 2 days", { exact: true })).toBeVisible();
            await expect(notice.getByText(finding.proposed_wording, { exact: true })).toBeVisible();
            await expect(notice.getByText("Unavailable evidence (reported by reviewer) · Insurance Schedule", { exact: true })).toBeVisible();
            await expect(notice.getByText(auditQuote, { exact: true })).toBeVisible();
            const pinnedLink = await notice.getByRole("link", { name: /^Connected-Amendment.docx/ }).getAttribute("href");
            expect(pinnedLink).toContain(finding.amendment.source.version_id);
            const pinnedFile = await owner.request.get(pinnedLink!);
            expect(pinnedFile.status()).toBe(200);
            expect(createHash("sha256").update(await pinnedFile.body()).digest("hex")).toBe(finding.amendment.source.content_sha256);
            expect((await owner.request.post(path, { data: {
                ...previewData, amendment: { source_index: 1, excerpt: "The notice period is 99 days." },
            } })).status()).toBe(409);
            const playbookPath = `/api/playbooks/${fixture.playbookId}`;
            const playbook = await (await owner.request.get(playbookPath)).json();
            expect((await owner.request.put(playbookPath, { data: {
                content: { ...playbook.content, rules: playbook.content.rules.map((rule: { standard: object }) =>
                    ({ ...rule, standard: { ...rule.standard, criteria: "The notice period must not exceed 46 days." } })) },
            } })).status()).toBe(200);
            const staleSave = await owner.request.post(path, { data: {
                ...previewData, save: { request_id: crypto.randomUUID(), preview_sha256: finding.preview_sha256 },
            } });
            expect(staleSave.status()).toBe(409);
            expect((await owner.request.put(playbookPath, { data: { content: playbook.content } })).status()).toBe(200);
            const started = owner.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/notice-runs"));
            await expect(notice.getByRole("button", { name: "Save draft review report" })).toHaveCount(0);
            await notice.getByRole("button", { name: "Confirm and prepare privately" }).click();
            const startResponse = await started;
            expect(startResponse.status()).toBe(200);
            const run = await startResponse.json();
            expect(run.report_id).toBeNull();
            expect(run.handoff).toMatchObject({ coordinator: "master@1", drafting: "work-product-drafting@1" });
            await owner.goto(`/projects/${fixture.matterId}/drafts`, { waitUntil: "domcontentloaded" });
            await owner.reload({ waitUntil: "domcontentloaded" });
            await owner.getByRole("button", { name: /^Supplier notice review inputs/ }).click();
            const reviews = owner.getByRole("region", { name: "Contract review runs" });
            await reviews.getByRole("button", { name: /^Reopen review/ }).click();
            await reviews.getByText("Assistant handoff", { exact: true }).click();
            await expect(reviews.getByText(/Evidence Review · evidence-review@1/)).toBeVisible();
            await expect(reviews.getByText(/Assigned notice-report@1/)).toBeVisible();
            await expect(reviews).toContainText(finding.proposed_wording, { timeout: 30000 });
            const savedResponse = owner.waitForResponse(response => response.url().endsWith(`/notice-runs/${run.id}/decisions`));
            await reviews.getByRole("button", { name: "Save report to Matter" }).click();
            const savedNotice = await savedResponse;
            expect(savedNotice.status()).toBe(200);
            const savedRun = await savedNotice.json();
            expect(savedRun.status).toBe("completed");
            noticeReportPath = `/api/projects/${fixture.matterId}/work-products/${savedRun.report_id}`;
            const savedFinding = { saved: await (await owner.request.get(noticeReportPath)).json() };
            expect(savedFinding.saved.version.id).toBe(run.id);
            const replay = await owner.request.post(savedNotice.url(), { data: savedNotice.request().postDataJSON() });
            expect(replay.status()).toBe(200);
            expect(await replay.json()).toEqual(savedRun);
            expect(savedRun.handoff).toEqual(run.handoff);
            await reviews.getByRole("button", { name: "Open saved report", exact: true }).click();
            await expect(owner.getByLabel("Draft text", { exact: true })).toHaveValue(savedFinding.saved.version.body);
            for (const marker of [finding.amendment.excerpt, finding.proposed_wording, finding.rule.snapshot_sha256,
                "Insurance Schedule", auditQuote]) expect(savedFinding.saved.version.body).toContain(marker);
            expect(createHash("sha256").update(await (await owner.request.get(pinnedLink!)).body()).digest("hex")).toBe(finding.amendment.source.content_sha256);
            const loadedReport = await owner.request.get(noticeReportPath);
            expect((await loadedReport.json()).notice_evidence_status).toBe("current");
            let reportText = savedFinding.saved.version.body;
            const reportSaved = performance.now();
            if (fixture.reviewer) {
                const review = owner.getByRole("region", { name: "Folio review", exact: true });
                await review.getByRole("button", { name: "Manage Matter reviewer" }).click();
                await review.getByLabel("Matter reviewer email", { exact: true }).fill(fixture.reviewer.email);
                await review.getByRole("button", { name: "Assign reviewer", exact: true }).click();
                await expect(review.getByText(fixture.reviewer.email, { exact: true })).toBeVisible();
                await review.getByRole("button", { name: "Submit revision 1 for review" }).click();
                await expect(review.getByText("In review · Revision 1", { exact: true })).toBeVisible();
                const reviewerContext = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
                try {
                    const reviewer = await reviewerContext.newPage();
                    reviewer.on("pageerror", error => pageErrors.push(error.message));
                    await signIn(reviewer, fixture.reviewer);
                    await reviewer.goto(`/projects/${fixture.matterId}/drafts`, { waitUntil: "domcontentloaded" });
                    await reviewer.getByRole("button", { name: /^Contract notice review/ }).click();
                    const reviewerPanel = reviewer.getByRole("region", { name: "Folio review", exact: true });
                    await reviewerPanel.getByRole("button", { name: "Request changes", exact: true }).click();
                    const reason = "Clarify that the audit-rights question remains with counsel.";
                    await reviewerPanel.getByRole("textbox", { name: "Changes requested", exact: true }).fill(reason);
                    await reviewerPanel.getByRole("button", { name: "Send changes request", exact: true }).click();
                    await expect(reviewerPanel.getByText("Changes requested · Revision 1", { exact: true })).toBeVisible();
                    await expect(reviewerPanel.getByRole("list", { name: "Review history" }).getByText(reason, { exact: true })).toBeVisible();
                    await review.getByRole("button", { name: "Reload review", exact: true }).click();
                    await expect(review.getByText("Changes requested · Revision 1", { exact: true })).toBeVisible();
                    reportText += "\n\nCounsel review of the audit-rights clause remains open.";
                    await owner.getByLabel("Draft text", { exact: true }).fill(reportText);
                    await owner.getByRole("button", { name: "Save revision", exact: true }).click();
                    await review.getByRole("button", { name: "Submit revision 2 for review", exact: true }).click();
                    await expect(review.getByText("In review · Revision 2", { exact: true })).toBeVisible();
                    await reviewer.getByRole("button", { name: "Reload current revision", exact: true }).click();
                    await reviewerPanel.getByRole("button", { name: "Approve revision 2", exact: true }).click();
                    await expect(reviewerPanel.getByText("Approved · Revision 2", { exact: true })).toBeVisible();
                    await review.getByRole("button", { name: "Reload review", exact: true }).click();
                    await expect(review.getByText("Approved · Revision 2", { exact: true })).toBeVisible();
                    const exportStarted = performance.now();
                    const approvedDocx = await downloadXml(owner, "Export approved DOCX", /approved r2\.docx$/);
                    const exportFinished = performance.now();
                    for (const marker of ["APPROVED WORK PRODUCT", "Revision 2", "Reviewed by", "Evidence SHA-256",
                        "Counsel review of the audit-rights clause remains open.", finding.amendment.source.version_id]) {
                        expect(approvedDocx).toContain(marker);
                    }
                    expect(approvedDocx).not.toContain("DRAFT — NOT APPROVED");
                    expect(await downloadXml(owner, "Export revision 2 DOCX")).toContain("DRAFT — NOT APPROVED");
                    if (fixture.retainReviewArtifacts && process.env.NORTHWRIT_BROWSER_REPORT) {
                        const persisted = await owner.request.get(noticeReportPath);
                        expect(persisted.ok()).toBe(true);
                        const { version } = await persisted.json();
                        const decision = await owner.request.get(`${noticeReportPath}/versions/${version.id}/review`);
                        expect(decision.ok()).toBe(true);
                        const { review: approval } = await decision.json();
                        expect(approvedDocx).toContain(approval.event_id);
                        expect(approvedDocx).toContain(version.id);
                        const output = dirname(process.env.NORTHWRIT_BROWSER_REPORT);
                        const files = [
                            { filename: "Synthetic-Original-Agreement.docx", bytes: await fs.readFile(fixture.sourceFile), sha256: finding.original.source.content_sha256 },
                            { filename: "Synthetic-Executed-Amendment.docx", bytes: await pinnedFile.body(), sha256: finding.amendment.source.content_sha256 },
                            { filename: "Synthetic-Approved-Notice-Report.docx", bytes: approvedBytes! },
                        ];
                        for (const { filename, bytes, sha256 } of files) {
                            if (sha256) expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
                            await fs.writeFile(join(output, filename), bytes, { mode: 0o600 });
                        }
                        contract = {
                            report_version_id: version.id,
                            revision: version.revision,
                            approval_id: approval.event_id,
                            reviewer_label: approval.events[0].actor_label,
                            approved_at: approval.events[0].created_at,
                            sources: [finding.original, finding.amendment],
                            rule: finding.rule,
                            excess_days: finding.excess_days,
                            proposed_wording: finding.proposed_wording,
                            missing_schedule: finding.missing_schedule,
                            audit_excerpt: finding.audit_excerpt,
                            cases: {
                                pinned_notice_report_ms: Math.round(reportSaved - reviewStarted),
                                reviewer_handoff_ms: Math.round(exportStarted - reportSaved),
                                approved_docx_ms: Math.round(exportFinished - exportStarted),
                            },
                            files: files.map(({ filename, bytes }) => ({ filename, sha256: createHash("sha256").update(bytes).digest("hex") })),
                        };
                    }
                } finally { await reviewerContext.close(); }
            }
            expect((await owner.request.put(playbookPath, { data: {
                content: { ...playbook.content, rules: playbook.content.rules.map((rule: { standard: object }) =>
                    ({ ...rule, standard: { ...rule.standard, criteria: "The notice period must not exceed 44 days." } })) },
            } })).status()).toBe(200);
            await owner.getByRole("button", { name: "Reload current revision", exact: true }).click();
            await expect(owner.getByText("The notice review evidence has changed or is unavailable. Run a new notice review to refresh the report.", { exact: true })).toBeVisible();
            await expect(owner.getByLabel("Draft text", { exact: true })).toHaveValue(reportText);
            if (fixture.reviewer) {
                const review = owner.getByRole("region", { name: "Folio review", exact: true });
                await expect(review.getByText("In review · Revision 2", { exact: true })).toBeVisible();
                await expect(review.getByText("Approval invalidated", { exact: true })).toBeVisible();
                await expect(review.getByRole("button", { name: "Export approved DOCX", exact: true })).toHaveCount(0);
            }
            expect((await owner.request.put(playbookPath, { data: { content: playbook.content } })).status()).toBe(200);
            await owner.getByRole("button", { name: /^Connected advice/ }).click();
            console.log("STEP pinned notice review, rule-change conflict and saved proposal verified");
        }
        await signIn(viewer, fixture.viewer);
        console.log("STEP independent viewer signed in");
        await viewer.goto(`/projects/${fixture.matterId}/drafts${noticeReportPath ? "?intake=notice" : ""}`, { waitUntil: "domcontentloaded" });
        if (noticeReportPath) {
            await viewer.getByRole("button", { name: /^Contract notice review/ }).click();
            await expect(viewer.getByRole("region", { name: "Contract intake plan" })).toHaveCount(0);
            await expect(viewer.getByLabel("Draft text", { exact: true })).toHaveValue(/exceeds the selected ceiling by 2 days/);
            await expect(viewer.getByRole("region", { name: "Contract Intelligence" })).toHaveCount(0);
        }
        await viewer.getByRole("button", { name: /^Connected advice/ }).click();
        await expect(viewer.getByLabel("Draft text", { exact: true })).toHaveAttribute("readonly", "");
        await expect(viewer.getByRole("button", { name: "New draft", exact: true })).toHaveCount(0);
        await expect(viewer.getByRole("button", { name: "Save revision", exact: true })).toHaveCount(0);
        await viewer.getByLabel("Compare with revision", { exact: true }).selectOption({ label: "Revision 2" });
        await expect(viewer.getByRole("region", { name: "Revision comparison" }).getByRole("heading", { name: "Revision 2 to revision 3" })).toBeVisible();
        expect(await downloadXml(viewer, "Export revision 3 DOCX")).toContain("Original connected advice");
        const history = await (await viewer.request.get(`${base}/versions`)).json();
        expect(history.versions.map((item: { revision: number }) => item.revision)).toEqual([3, 2, 1]);
        const versionTwo = history.versions.find((item: { revision: number }) => item.revision === 2);
        const viewerSourceReview = `${base}/versions/${versionTwo.id}/source-review`;
        const viewerReview = await viewer.request.get(viewerSourceReview);
        expect(viewerReview.status()).toBe(200);
        expect(await viewerReview.json()).toMatchObject({ can_record: false, replacements: [{ rationale: reason }] });
        expect((await viewer.request.post(viewerSourceReview, {
            data: { previous_index: 0, replacement_index: 0, rationale: reason },
        })).status()).toBe(403);
        const deniedWrite = await viewer.request.post(`${base}/versions`, { data: { request_id: crypto.randomUUID(), expected_version_id: history.current_version_id, title: "Denied", body: "Denied", scope: "", assumptions: "", sources: [] } });
        expect(deniedWrite.status()).toBe(403);
        expect(await deniedWrite.json()).toMatchObject({ detail: expect.stringMatching(/editor/i) });
        expect((await viewer.request.get(`/api/projects/${fixture.foreignMatterId}`)).status()).toBe(200); // Viewer owns firm B.
        const foreignDenied = await viewer.request.get(`/api/single-documents/${fixture.foreignSourceId}`);
        expect(foreignDenied.status()).toBe(403);
        expect(await foreignDenied.json()).toEqual({ detail: "You do not have access to this document." });
        const issued = await (await viewer.request.get(`/api/single-documents/${source!.id}/url`)).json();
        const beforeRevocation = await fetch(issued.url); // No recipient cookies or Authorization.
        expect(beforeRevocation.status).toBe(200);
        expect(beforeRevocation.headers.get("cache-control")).toBe("private, no-store");
        await beforeRevocation.arrayBuffer();
        const token = new URL(issued.url).pathname.split("/").at(-1)!;
        const capability = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
        expect(capability.e - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(3600);
        expect(capability.e - Math.floor(Date.now() / 1000)).toBeGreaterThan(3500);
        expect((await owner.request.delete(`/api/projects/${fixture.matterId}/access/${encodeURIComponent(fixture.viewer.email)}`)).ok()).toBe(true);
        if (noticeReportPath) expect((await viewer.request.get(noticeReportPath)).status()).toBe(404);
        for (const resource of [`/api/projects/${fixture.matterId}`, base, `${base}/versions`, `${base}/versions/${saved.version.id}`, `/api/single-documents/${source!.id}/url`]) expect((await viewer.request.get(resource)).status()).toBe(404);
        expect((await viewer.request.get(`/api/single-documents/${source!.id}`)).status()).toBe(403);
        expect((await viewer.request.post(`${base}/versions/${history.current_version_id}/export`)).status()).toBe(404);
        // The original URL must be re-authorized, without minting another link.
        const revokedLink = await fetch(issued.url);
        expect(revokedLink.status).toBe(404);
        expect(revokedLink.headers.get("cache-control")).toBe("private, no-store");
        expect((await owner.request.get(issued.url)).status()).toBe(404);
        const ownerLink = await (await owner.request.get(`/api/single-documents/${source!.id}/url`)).json();
        expect((await owner.request.get(ownerLink.url)).status()).toBe(200);
        console.log("STEP revoked requests and issued-link revocation verified");
        await viewer.reload({ waitUntil: "domcontentloaded" });
        await expect(viewer.getByText("Matter unavailable. Return to Matters to choose an accessible matter.", { exact: true })).toBeVisible();
        await expect(viewer.getByLabel("Draft text", { exact: true })).toHaveCount(0);
        await expect(viewer.getByRole("region", { name: "Revision comparison" })).toHaveCount(0);
        await owner.getByLabel("Draft text", { exact: true }).fill("Private unsaved edits recovered after reload.");
        await expect(owner.getByRole("status").filter({ hasText: /^Recovery saved$/ })).toBeVisible();
        owner.once("dialog", dialog => dialog.accept());
        await owner.reload({ waitUntil: "domcontentloaded" });
        await owner.getByRole("region", { name: "Private recovery copies" }).getByRole("button", { name: "Recover edits", exact: true }).first().click();
        await expect(owner.getByLabel("Draft text", { exact: true })).toHaveValue("Private unsaved edits recovered after reload.");
        const current = await (await owner.request.get(base)).json();
        // A concurrent edit must not be overwritten by recovering an older base.
        const advanced = await owner.request.post(`${base}/versions`, { data: {
            request_id: crypto.randomUUID(), expected_version_id: current.work_product.current_version_id,
            title: current.version.title, body: "Concurrent saved revision.", scope: current.version.scope,
            assumptions: current.version.assumptions, sources: current.version.sources.map((ref: { document_id: string; version_id: string; content_sha256: string; locator?: string }) => ({ document_id: ref.document_id, version_id: ref.version_id, content_sha256: ref.content_sha256, locator: ref.locator })),
        } });
        expect(advanced.status()).toBe(201);
        await owner.getByRole("button", { name: "Save revision", exact: true }).click();
        await expect(owner.getByText(/Save conflict:/)).toBeVisible();
        await expect(owner.getByLabel("Draft text", { exact: true })).toHaveValue("Private unsaved edits recovered after reload.");
        await owner.getByRole("button", { name: "Documents", exact: true }).click();
        await owner.getByRole("button", { name: "Discard changes", exact: true }).click();
        await expect(owner).toHaveURL(new RegExp(`/projects/${fixture.matterId}$`));
        await owner.getByRole("button", { name: "Drafts", exact: true }).click();
        await expect(owner.getByRole("region", { name: "Private recovery copies" }).getByRole("button", { name: "Recover edits", exact: true })).toHaveCount(0);
        console.log("STEP private recovery reload conflict and discard passed");
        await owner.getByRole("button", { name: /^Connected advice/ }).click();
        await owner.getByLabel("Draft text", { exact: true }).fill("Private edits preserved across Back and Forward.");
        await expect(owner.getByRole("status").filter({ hasText: /^Recovery saved$/ })).toBeVisible();
        const returningContext = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
        try {
            const returning = await returningContext.newPage();
            await signIn(returning, fixture.owner);
            const copies = await returning.request.get(`/api/projects/${fixture.matterId}/work-products/recoveries`);
            expect(copies.ok()).toBe(true);
            expect((await copies.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Connected advice" })]));
        } finally { await returningContext.close(); }
        await owner.goBack({ waitUntil: "domcontentloaded" });
        await expect(owner).toHaveURL(new RegExp(`/projects/${fixture.matterId}$`));
        await owner.goForward({ waitUntil: "domcontentloaded" });
        await expect(owner).toHaveURL(new RegExp(`/projects/${fixture.matterId}/drafts$`));
        await owner.getByRole("region", { name: "Private recovery copies" }).getByRole("button", { name: "Recover edits", exact: true }).first().click();
        await expect(owner.getByLabel("Draft text", { exact: true })).toHaveValue("Private edits preserved across Back and Forward.");
        console.log("STEP private recovery after fresh sign-in and browser history passed");
        expect(pageErrors).toEqual([]);
        if (process.env.NORTHWRIT_BROWSER_REPORT)
            await fs.writeFile(process.env.NORTHWRIT_BROWSER_REPORT,
                JSON.stringify({ platform: browserPlatform, version: browser.version(), contract }), { mode: 0o600 });
    } finally { await ownerContext.close(); await viewerContext.close(); }
});
