import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";

test("start both agents, review a contract report and continue a live memo into Folio", async ({ page }) => {
    test.setTimeout(540_000);
    page.setDefaultNavigationTimeout(150_000);
    page.setDefaultTimeout(60000);
    const fixture = JSON.parse(await fs.readFile(process.env.NORTHWRIT_ACCEPTANCE_MANIFEST!, "utf8"));
    // The server-rendered form is visible before the client login handler attaches.
    await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/session"),
        page.goto("/login", { waitUntil: "load" }),
    ]);
    await page.locator("#email").fill(fixture.owner.email);
    await page.locator("#password").fill(fixture.owner.password);
    await page.locator('button[type="submit"]').click();
    // An onboarded account goes through /onboarding/profile before /assistant.
    // A direct Matter navigation during that redirect can be overwritten.
    await page.waitForURL(url => url.pathname === "/assistant", { waitUntil: "domcontentloaded" });
    await page.goto(`/projects/${fixture.matterId}/research`, { waitUntil: "domcontentloaded" });
    const pane = page.getByRole("region", { name: "Research to Memo" });
    const agents = page.getByRole("button", { name: "Agents", exact: true });
    await agents.focus();
    await agents.press("Enter");
    await expect(page.getByRole("region", { name: "Runs", exact: true })).toBeVisible({ timeout: 60000 });
    const catalog = page.getByRole("link", { name: "My Agents", exact: true });
    await catalog.click();
    await page.getByRole("link", { name: "Start Contract Review" }).click();
    const contract = fixture.contractStarter;
    await page.getByRole("button", { name: new RegExp(contract.title) }).first().click();
    const review = page.getByRole("region", { name: "Contract Intelligence" });
    await review.getByRole("button", { name: "Review contract notice" }).click();
    await review.getByLabel("Playbook", { exact: true }).selectOption(contract.bookId);
    await review.getByLabel("Notice rule", { exact: true }).selectOption("notice");
    await review.getByLabel("Original agreement", { exact: true }).selectOption("0");
    await review.getByLabel("Operative amendment", { exact: true }).selectOption("1");
    await review.getByLabel("Original notice sentence").fill(contract.agreement);
    await review.getByLabel("Operative notice sentence").fill(contract.amendment);
    await review.getByRole("button", { name: "Preview notice finding" }).click();
    await expect(review.getByText("Operative notice period exceeds the ceiling by 2 days")).toBeVisible();
    await review.getByRole("button", { name: "Confirm and prepare privately" }).click();
    await review.getByRole("link", { name: "Open review in Agents" }).click();
    await expect(page).toHaveURL(url => url.pathname.endsWith("/agents") && url.searchParams.has("notice"));
    const report = page.getByRole("region", { name: "Contract review runs" });
    await expect(report.getByRole("button", { name: "Save report to Matter" })).toBeVisible({ timeout: 30000 });
    const reportUrl = page.url();
    const approvals = page.getByRole("link", { name: "Approvals", exact: true });
    await approvals.click();
    await page.getByRole("link", { name: /Contract Review.*Review sharing/ }).click();
    await expect(page).toHaveURL(reportUrl);
    await page.reload({ waitUntil: "domcontentloaded" });
    await report.getByRole("button", { name: "Save report to Matter" }).click();
    await expect(report.getByRole("button", { name: "Open saved report" })).toBeVisible({ timeout: 30000 });
    await approvals.click();
    await expect(page.getByText("No pending decisions.")).toBeVisible();
    await catalog.click();
    await page.getByRole("link", { name: "Start Research Memo" }).click();
    await pane.getByRole("button", { name: "Retrieve memo sources" }).click();
    await expect(pane.locator("blockquote")).toHaveCount(5, { timeout: 60000 });
    const runUrl = new URL(page.url());
    const runId = runUrl.searchParams.get("run");
    expect(runId).toBeTruthy();
    await pane.getByRole("link", { name: "Open run in Research" }).click();
    await expect(page).toHaveURL(url => url.searchParams.get("draft") === runId);
    await pane.getByRole("button", { name: "Approve sources and draft" }).click();
    await expect(pane.getByRole("status")).toContainText("Preparing", { timeout: 30000 });
    const url = page.url();
    await page.reload({ waitUntil: "domcontentloaded" });
    const edit = pane.getByLabel("Edit application");
    await expect(edit).toBeVisible({ timeout: 265000 });
    await expect(edit).toHaveValue(/email/);
    await expect(page).toHaveURL(url);
    await pane.getByRole("link", { name: "Open run in Agents" }).click();
    await expect(page).toHaveURL(runUrl.href);
    await pane.getByRole("link", { name: "Back to runs" }).click();
    await page.getByRole("link", { name: /First draft prepared/ }).first().click();
    await expect(page).toHaveURL(runUrl.href);
    await page.setViewportSize({ width: 390, height: 844 });
    const inspect = pane.locator("summary", { hasText: "Inspect section 19" });
    await inspect.focus();
    await inspect.press("Enter");
    await expect(pane.locator("details[open] blockquote")).toBeVisible();
    expect(await pane.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await inspect.press("Enter");
    await expect(inspect).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 900 });
    const support = pane.getByRole("combobox");
    const reasons = pane.getByLabel(/^Reason ·/);
    const notes = ["Form alone and the parties’ choice", "Invited email reply and no alternate method",
        "Both parties consented", "Other law and prescribed methods remain relevant",
        "Prescribed requirements excluded", "Excluded instruments and documents of title"];
    for (let i = 0; i < notes.length; i++) {
        await reasons.nth(i).fill(i === 1 ? "Please address the named email address." : notes[i]);
        if (i !== 1) await support.nth(i).selectOption("verified");
    }
    await pane.getByRole("button", { name: "Request changes" }).click();
    await expect(pane.getByRole("status")).toHaveText("Changes requested");
    const revised = "The supplier invited acceptance by reply to a named email address and the buyer replied there. Both agreed to email without another required method, so the offer and acceptance may be expressed electronically. This addresses form only.";
    await edit.fill(revised);
    await pane.getByRole("button", { name: "Submit revision" }).click();
    await expect(pane.getByRole("status")).toHaveText("Revision submitted");
    for (let i = 0; i < notes.length; i++) {
        await reasons.nth(i).fill(notes[i]);
        await support.nth(i).selectOption("verified");
    }
    await pane.getByRole("button", { name: "Save CiteCheck" }).click();
    await expect(pane.getByRole("button", { name: "Approve and save memo" })).toBeVisible();
    await approvals.click();
    await page.getByRole("link", { name: /Research Memo.*Review memo/ }).click();
    await expect(page).toHaveURL(runUrl.href);
    await pane.getByRole("button", { name: "Approve and save memo" }).click();
    const download = page.waitForEvent("download");
    await pane.getByRole("link", { name: "Download approved DOCX" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.docx$/);
    await pane.getByRole("button", { name: "Create Folio draft" }).click();
    const body = page.locator("#draft-body");
    await expect(body).toHaveValue(/The supplier invited acceptance/, { timeout: 60000 });
    await expect(page.getByText("DRAFT — NOT APPROVED", { exact: true })).toBeVisible();
    const workingText = (await body.inputValue()) + "\n\nFolio reviewer note.";
    await body.fill(workingText);
    await page.getByRole("button", { name: "Save revision", exact: true }).click();
    await expect(page.getByText("Revision 2 · Current when loaded", { exact: true })).toBeVisible({ timeout: 30000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(body).toHaveValue(workingText, { timeout: 60000 });
    await agents.click();
    await page.getByRole("link", { name: /Folio draft created/ }).first().click();
    await expect(page).toHaveURL(runUrl.href);
    await pane.getByRole("link", { name: "Open Folio draft" }).click();
    await expect(body).toHaveValue(workingText, { timeout: 60000 });
    await page.getByRole("link", { name: "Review original memo and citations" }).click();
    await expect(page).toHaveURL(/\?memo=/);
    await page.reload({ waitUntil: "domcontentloaded" });
    const checks = page.getByRole("region", { name: "CiteCheck" });
    await expect(checks.getByText(notes[1], { exact: true })).toBeVisible({ timeout: 60000 });
    await checks.getByRole("link", { name: "Open exact passage for s. 19", exact: true }).first().click();
    await expect(page).toHaveURL(/section=19&digest=[a-f0-9]{64}/);
    await expect(page.getByRole("link", { name: "Back to saved memo" })).toBeVisible();
});
