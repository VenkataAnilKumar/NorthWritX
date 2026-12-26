import fs from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

type ResearchFixture = {
    matterId: string;
    unavailableMatterId: string;
    researchOntario?: boolean;
    owner: { email: string; password: string };
};

async function readFixture(): Promise<ResearchFixture> {
    return JSON.parse(await fs.readFile(process.env.NORTHWRIT_ACCEPTANCE_MANIFEST!, "utf8"));
}

async function openResearch(page: Page, fixture: ResearchFixture) {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.locator("#email").fill(fixture.owner.email);
    await page.locator("#password").fill(fixture.owner.password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });

    await page.goto(`/projects/${fixture.matterId}/overview`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Research", exact: true }).click();
    const research = page.getByRole("region", { name: "Matter research" });
    await expect(research.getByRole("heading", { name: "Research", exact: true })).toBeVisible();
    return research;
}

test("matter research opens an exact historical passage after reload", async ({ page }) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(20_000);
    page.setDefaultNavigationTimeout(60_000);
    const fixture = await readFixture();
    test.skip(Boolean(fixture.researchOntario), "This run uses the Ontario statute collection");
    const research = await openResearch(page, fixture);
    const question = "How can the buyer accept this synthetic offer?";
    await page.getByLabel("Research question").fill("What federal filing rules apply?");
    await page.getByLabel("Jurisdiction").selectOption("CA-FED");
    await page.getByLabel("As-of date").fill("2024-06-01");
    await page.getByRole("button", { name: "Find passage" }).click();
    await expect(research.getByText("The selected collection only covers Ontario. It contains no federal sources.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Open exact passage" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save memo" })).toHaveCount(0);

    await page.getByLabel("Jurisdiction").selectOption("CA-ON");
    await page.getByLabel("Research question").fill(question);
    await page.getByLabel("As-of date").fill("2026-01-01");
    await page.getByRole("button", { name: "Find passage" }).click();
    await expect(research.getByText("No source version is available for that date.")).toBeVisible();

    await page.getByLabel("As-of date").fill("2024-06-01");
    await page.getByRole("button", { name: "Find passage" }).click();
    const excerpt = page.getByText("acceptance may be sent electronically if the offer identifies the receiving address.", { exact: false });
    await expect(excerpt).toBeVisible();
    await page.getByRole("link", { name: "Open exact passage" }).click();
    await expect(page).toHaveURL(/version=synthetic-electronic-agreement-2024/);
    await expect(excerpt).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(excerpt).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to source lookup" })).toBeVisible();

    await page.getByRole("link", { name: "Back to source lookup" }).click();
    await page.getByLabel("Research question").fill(question);
    await page.getByLabel("As-of date").fill("2024-06-01");
    await page.getByRole("button", { name: "Find passage" }).click();
    const dateField = page.getByLabel("As-of date");
    await page.getByLabel("Finding").fill("Temporary unsaved finding");
    await expect(dateField).toBeDisabled();
    await page.getByRole("button", { name: "Discard draft", exact: true }).click();
    const discard = page.getByRole("dialog", { name: "Discard this draft memo?" });
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByLabel("Finding")).toHaveValue("Temporary unsaved finding");
    await expect(dateField).toBeDisabled();
    await page.getByRole("button", { name: "Discard draft", exact: true }).click();
    await discard.getByRole("button", { name: "Discard draft", exact: true }).click();
    await expect(page.getByLabel("Finding")).toHaveValue("");
    await expect(dateField).toBeEnabled();

    const finding = "The 2024 fixture requires the offer to identify the receiving address.";
    await page.getByLabel("Finding").fill(finding);
    const sent = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/research/memos"));
    await page.getByRole("button", { name: "Save memo", exact: true }).click();
    const memoInput = (await sent).postDataJSON();
    await expect(page).toHaveURL(/memo=[0-9a-f-]+/);
    await expect(page.getByText(finding, { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: question })).toBeVisible();
    await expect(excerpt).toBeVisible();
    const memoUrl = page.url();
    await page.getByRole("link", { name: "Open exact passage" }).click();
    await expect(page).toHaveURL(/version=synthetic-electronic-agreement-2024.*digest=[a-f0-9]{64}/);
    await expect(excerpt).toBeVisible();
    const mismatched = new URL(page.url());
    mismatched.searchParams.set("digest", "0".repeat(64));
    await page.goto(mismatched.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.getByText("The cited passage is unavailable.")).toBeVisible();
    await expect(excerpt).toHaveCount(0);
    await page.goto(memoUrl, { waitUntil: "domcontentloaded" });
    const memosUrl = `/api/projects/${fixture.matterId}/research/memos`;
    const headers = { Origin: new URL(page.url()).origin };
    const replay = await page.request.post(memosUrl, { headers, data: memoInput });
    expect(replay.ok()).toBe(true);
    expect((await replay.json()).id).toBe(memoInput.id);
    const invalid = await page.request.post(memosUrl, { headers, data: { ...memoInput, as_of: "2025-01-01" } });
    expect(invalid.status()).toBe(409);
    await page.getByRole("link", { name: "Back to research", exact: true }).click();
    await expect(page.getByRole("link", { name: question, exact: true })).toHaveCount(1);
    await page.getByRole("button", { name: "Older memos" }).click();
    await expect(page.getByRole("link", { name: "Archive fixture 1", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Older memos" })).toHaveCount(0);
    await page.getByRole("button", { name: "Newer memos" }).click();
    await expect(page.getByRole("link", { name: question, exact: true })).toHaveCount(1);

    await page.getByLabel("Research question").fill("How is consent established in the 2025 exercise?");
    await dateField.fill("2025-06-01");
    await page.getByRole("button", { name: "Find passage" }).click();
    const contents = "Synthetic parties agreed to email.";
    await page.getByLabel("Finding").fill(contents);
    await research.getByRole("button", { name: "Start source check" }).click();
    await research.getByRole("button", { name: "Approve and save memo" }).click();
    const panel = research.getByRole("region", { name: "Test filing" });
    await panel.getByRole("button", { name: "Review test filing" }).click();
    await expect(panel.getByText("File memo · Revision 1")).toBeVisible();
    await expect(panel.getByText("Isolated test archive")).toBeVisible();
    await expect(panel.getByText("Synthetic review team")).toBeVisible();
    await expect(panel.locator("pre")).toContainText(contents);
    await page.reload({ waitUntil: "domcontentloaded" });
    await panel.getByRole("button", { name: "Approve test filing" }).click();
    await expect(panel.getByText("Test filing confirmed.")).toBeVisible({ timeout: 20000 });
    const receipt = await panel.getByText(/^Receipt · /).innerText();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(panel.getByText(receipt, { exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Approve test filing" })).toHaveCount(0);

    await page.goto(`/projects/${fixture.unavailableMatterId}/research`, { waitUntil: "domcontentloaded" });
    await expect(research.getByRole("status")).toHaveText("Research is unavailable for this Matter.");
    await expect(page.getByRole("button", { name: "Research", exact: true })).toHaveCount(0);
});

test("Ontario research saves and reopens an attributed statute memo", async ({ page, browser }) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(20_000);
    page.setDefaultNavigationTimeout(60_000);
    const fixture = await readFixture();
    test.skip(!fixture.researchOntario, "This run uses the synthetic collection");
    const research = await openResearch(page, fixture);
    const scopeStarted = performance.now();
    const question = "Two Ontario businesses agree to use email for their routine services agreement. The supplier sends an offer inviting reply to a named address and the buyer replies with unqualified acceptance. Can both be expressed by email?";
    const finding = [
        "On the stated facts, the supplier may make the offer and the buyer may express acceptance by email under s. 19(1)(a).",
        "The parties agreed to use email, addressing consent under s. 3(1), and the offer invited a reply.",
        "Section 19(2) allows the parties to agree otherwise. Under s. 19(3), electronic form alone does not invalidate the contract or make it unenforceable.",
        "This conclusion assumes no other applicable law or regulation requires a different form or method or excludes the transaction (ss. 26, 28 and 31).",
        "The memo addresses whether the offer and acceptance can be expressed by email. Other formation or enforceability issues remain open.",
    ].join(" ");
    const notice = "© King's Printer for Ontario, 2000. This reproduction is not an official version.";
    const sectionLabels = ["s. 19", "s. 3(1)", "s. 26", "s. 28", "s. 31"];
    await expect(research.getByText(/Fixed collection of English provisions on electronic contracts from Electronic Commerce Act/)).toBeVisible();
    await expect(page.getByLabel("Research question")).toHaveAccessibleDescription(
        "The question is saved with the memo. Jurisdiction and date determine which provisions are shown.",
    );
    const openProvisions = research.getByRole("button", { name: "Open electronic contract provisions", exact: true });
    await page.getByLabel("Research question").fill(question);
    await page.getByLabel("As-of date").fill("2026-11-28");
    await openProvisions.click();
    await expect(research.getByText("No source version is available for that date.")).toBeVisible();
    await page.getByLabel("As-of date").fill("2026-11-27");
    await page.getByLabel("Jurisdiction").selectOption("CA-FED");
    await openProvisions.click();
    await expect(research.getByText("The selected collection only covers Ontario. It contains no federal sources.")).toBeVisible();
    await page.getByLabel("Jurisdiction").selectOption("CA-ON");
    await openProvisions.click();
    await expect(research.getByText(notice, { exact: true })).toHaveCount(5);
    await expect(research.getByText("All 5 displayed passages will be saved with this memo.")).toBeVisible();
    await page.getByLabel("Finding").fill(finding);
    const sent = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/research/memos"));
    await page.getByRole("button", { name: "Save memo", exact: true }).click();
    const memoInput = (await sent).postDataJSON();
    await expect(page).toHaveURL(/memo=[0-9a-f-]+/);
    await expect(research.getByText(finding, { exact: true })).toBeVisible();
    const memoUrl = page.url();
    const memoSaved = performance.now();
    const citeCheck = research.getByRole("region", { name: "CiteCheck" });
    const claim = "Section 19(2) allows the parties";
    const context = "Section 19(2) allows the parties to agree otherwise.";
    const rationale = "Section 19(2) expressly makes subsection (1) subject to the parties' agreement.";
    await citeCheck.getByLabel("Claim from the finding").fill(claim);
    await citeCheck.getByLabel("Assessment", { exact: true }).selectOption("verified");
    await citeCheck.getByLabel("Rationale").fill(rationale);
    const saveAssessment = citeCheck.getByRole("button", { name: "Save assessment", exact: true });
    await expect(saveAssessment).toBeDisabled();
    await citeCheck.getByRole("checkbox", { name: "s. 19", exact: true }).check();
    const sentAssessment = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/assessments"));
    await saveAssessment.click();
    const assessmentInput = (await sentAssessment).postDataJSON();
    await expect(citeCheck.getByText("Assessment saved.")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(research.getByRole("heading", { name: question })).toBeVisible();
    await expect(citeCheck.getByText(rationale, { exact: true })).toBeVisible();
    await expect(citeCheck.getByText(context, { exact: true })).toBeVisible();
    await expect(citeCheck.locator("p").filter({ hasText: /^Verified$/ })).toBeVisible();
    const reopenedCitation = page.waitForResponse(response => response.request().method() === "GET" &&
        response.url().includes("/research/sources/on-eca-2000-2020-05-15-through-2026-11-27/19"));
    await citeCheck.getByRole("link", { name: "Open exact passage for s. 19", exact: true }).click();
    expect((await reopenedCitation).ok()).toBe(true);
    await expect(page).toHaveURL(/section=19&digest=[a-f0-9]{64}/);
    await research.getByRole("link", { name: "Back to saved memo" }).click();
    await expect(page).toHaveURL(memoUrl);
    await expect(research.getByText(notice, { exact: true })).toHaveCount(5);
    const citationsStarted = performance.now();
    for (const label of sectionLabels) {
        await research.getByRole("link", { name: `Open exact passage for ${label}`, exact: true }).click();
        await expect(page).toHaveURL(/version=on-eca-2000-2020-05-15-through-2026-11-27.*digest=[a-f0-9]{64}/);
        await expect(research.getByText(`Ontario legislation · ${label} · 2020-05-15 to 2026-11-27`, { exact: true })).toBeVisible();
        await expect(research.getByText(notice, { exact: true })).toBeVisible();
        await expect(research.getByRole("link", { name: "Ontario e-Laws source" })).toHaveAttribute("href", "https://www.ontario.ca/laws/statute/00e17");
        await page.goto(memoUrl, { waitUntil: "domcontentloaded" });
    }
    const citationsReopened = performance.now();
    const memosUrl = `/api/projects/${fixture.matterId}/research/memos`;
    const headers = { Origin: new URL(memoUrl).origin };
    const replay = await page.request.post(memosUrl, { headers, data: memoInput });
    expect(replay.ok()).toBe(true);
    expect((await replay.json()).id).toBe(memoInput.id);
    const invalid = await page.request.post(memosUrl, { headers, data: { ...memoInput, as_of: "2026-11-28" } });
    expect(invalid.status()).toBe(409);
    const assessmentsUrl = `${memosUrl}/${memoInput.id}/assessments`;
    const assessmentReplay = await page.request.post(assessmentsUrl, { headers, data: assessmentInput });
    expect(assessmentReplay.ok()).toBe(true);
    expect((await assessmentReplay.json()).id).toBe(assessmentInput.id);
    await page.route(`**${assessmentsUrl}`, async route => {
        if (route.request().method() !== "POST") return route.continue();
        const input = route.request().postDataJSON();
        await route.continue({ postData: { ...input, evidence: [{ ...input.evidence[0], content_sha256: "0".repeat(64) }] } });
    });
    const staleAssessment = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(assessmentsUrl));
    const memoRefetch = page.waitForResponse(response => response.request().method() === "GET" && response.url().endsWith(`${memosUrl}/${memoInput.id}`));
    const historyRefetch = page.waitForResponse(response => response.request().method() === "GET" && response.url().endsWith(assessmentsUrl));
    await citeCheck.getByLabel("Claim from the finding").fill(claim);
    await citeCheck.getByLabel("Assessment", { exact: true }).selectOption("verified");
    await citeCheck.getByLabel("Rationale").fill(rationale);
    await citeCheck.getByRole("checkbox", { name: "s. 19", exact: true }).check();
    await saveAssessment.click();
    expect((await staleAssessment).status()).toBe(409);
    expect((await memoRefetch).ok()).toBe(true);
    expect((await historyRefetch).ok()).toBe(true);
    await expect(citeCheck.getByText(context, { exact: true })).toHaveCount(1);

    const sameDate = await page.request.post(memosUrl, { headers, data: {
        ...memoInput, id: crypto.randomUUID(), based_on_memo_id: memoInput.id,
    } });
    expect(sameDate.status()).toBe(409);
    const absentPredecessor = await page.request.post(memosUrl, { headers, data: {
        ...memoInput, id: crypto.randomUUID(), based_on_memo_id: crypto.randomUUID(), as_of: "2026-11-26",
    } });
    expect(absentPredecessor.status()).toBe(404);

    await page.goto(memoUrl, { waitUntil: "domcontentloaded" });
    await research.getByRole("link", { name: "Start memo for a new as-of date" }).click();
    await expect(page.getByLabel("Research question")).toHaveValue(question);
    await expect(openProvisions).toBeDisabled();
    await page.getByLabel("As-of date").fill("2026-11-26");
    await openProvisions.click();
    await expect(page.getByLabel("Finding")).toHaveValue("");
    await page.getByLabel("Finding").fill("The new as-of date requires a fresh assessment of the scoped question.");
    const successorSave = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(memosUrl));
    await page.getByRole("button", { name: "Save memo", exact: true }).click();
    const successor = await (await successorSave).json();
    expect(successor).toMatchObject({ based_on_memo_id: memoInput.id, as_of: "2026-11-26" });
    expect(successor.id).not.toBe(memoInput.id);
    await expect(citeCheck.getByText("No claim assessments yet.")).toBeVisible();
    await research.getByRole("link", { name: "Open predecessor memo" }).click();
    await expect(page).toHaveURL(memoUrl);
    await expect(citeCheck.getByText(context, { exact: true })).toBeVisible();
    const runStarted = performance.now();
    await page.goto(`/projects/${fixture.matterId}/assistant/chat`, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "Check sources for a research memo" }).click();
    const runQuestion = "Which provision addresses consent to email?";
    await page.getByLabel("Research question").fill(runQuestion);
    await page.getByLabel("As-of date").fill("2026-11-25");
    await openProvisions.click();
    await page.getByLabel("Finding").fill("Examine section 3.");
    await research.getByRole("button", { name: "Start source check" }).click();
    await expect(page).toHaveURL(/run=[0-9a-f-]+/);
    const runUrl = page.url();
    await expect(research.getByText("Ready for review")).toBeVisible({ timeout: 20000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(research.getByText(notice, { exact: true })).toHaveCount(5);
    await research.getByRole("link", { name: "Back to research" }).click();
    await research.getByRole("link", { name: runQuestion }).click();
    await expect(page).toHaveURL(runUrl);
    await research.getByRole("button", { name: "Revise finding" }).click();
    const revised = "See section 3(1) for the consent requirement.";
    await research.getByLabel("Revised finding").fill(revised);
    await research.getByRole("button", { name: "Check revision" }).click();
    await expect(research.getByText(revised, { exact: true })).toBeVisible();
    await research.getByRole("button", { name: "Approve and save memo" }).click({ timeout: 20000 });
    await expect(research.getByText("Memo saved", { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await research.getByText("Run history", { exact: true }).click();
    await expect(research.getByText(/Revision 2 · Approved and saved/)).toBeVisible();
    await research.getByRole("link", { name: "Open saved memo" }).click();
    await expect(research.getByText(revised, { exact: true })).toBeVisible();
    await expect(research.getByText(notice, { exact: true })).toHaveCount(5);
    if (process.env.NORTHWRIT_BROWSER_REPORT) {
        const platform = await page.evaluate(() => navigator.platform);
        await fs.writeFile(process.env.NORTHWRIT_BROWSER_REPORT, JSON.stringify({
            platform: /^Win/i.test(platform) ? "windows" : /^Mac/i.test(platform) ? "macos" : /^Linux/i.test(platform) ? "linux" : "unknown",
            version: browser.version(),
            cases: {
                scope_and_save_ms: Math.round(memoSaved - scopeStarted),
                citecheck_save_and_reopen_ms: Math.round(citationsStarted - memoSaved),
                exact_citations_ms: Math.round(citationsReopened - citationsStarted),
                stale_request_and_successor_ms: Math.round(runStarted - citationsReopened),
                source_check_ms: Math.round(performance.now() - runStarted),
            },
        }), { mode: 0o600 });
    }
});
