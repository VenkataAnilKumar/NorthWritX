import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";

test("configure a notice team, inspect its private critique and approve the report", async ({ page }) => {
    test.setTimeout(600_000);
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
    await page.goto(`/projects/${fixture.matterId}/agents`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "Runs", exact: true })).toBeVisible({ timeout: 60000 });
    await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Agents", exact: true }).click();
    await page.getByRole("navigation", { name: "Agents sections" }).getByRole("link", { name: "Teams" }).click();
    const main = page.getByRole("main");
    // With the inbox switch on, each role is set on its member's page.
    const inboxEnabled = process.env.NEXT_PUBLIC_AGENT_INBOX === "1";
    const members = main.getByRole("navigation", { name: "Team members" });
    if (inboxEnabled) await members.getByRole("link", { name: "Work Product Drafting" }).click();
    await main.getByLabel("Drafting specialist").selectOption("findings-drafting@1");
    if (inboxEnabled) await members.getByRole("link", { name: "Term Review" }).click();
    await main.getByLabel("Review specialist").selectOption("completeness-critic@1");
    if (inboxEnabled) await members.getByRole("link", { name: "Team settings" }).click();
    await main.getByLabel("Maximum preparation attempts").selectOption("2");
    const path = `/projects/${fixture.matterId}/drafts?intake=notice&team=findings-complete-2`;
    await main.locator(`a[href="${path}"]`).click();
    const contract = fixture.contractStarter;
    await main.getByRole("button", { name: new RegExp(contract.title) }).first().click();
    const review = main.getByRole("region", { name: "Contract Intelligence" });
    await review.getByRole("button", { name: "Review contract notice" }).click();
    await review.getByLabel("Playbook", { exact: true }).selectOption(contract.bookId);
    await review.getByLabel("Notice rule", { exact: true }).selectOption("notice");
    await review.getByLabel("Original agreement", { exact: true }).selectOption("0");
    await review.getByLabel("Operative amendment", { exact: true }).selectOption("1");
    await review.getByLabel("Original notice sentence").fill(contract.agreement);
    await review.getByLabel("Operative notice sentence").fill(contract.amendment);
    await review.getByRole("button", { name: "Preview notice finding" }).click();
    await expect(review.getByLabel("Drafting specialist")).toHaveValue("findings-drafting@1", { timeout: 30000 });
    await expect(review.getByLabel("Review specialist")).toHaveValue("completeness-critic@1");
    await expect(review.getByLabel("Maximum preparation attempts")).toHaveValue("2");
    await expect(review.getByText("Proposed wording for counsel review")).toHaveCount(0);
    await review.getByRole("button", { name: "Confirm and prepare privately" }).click();
    await review.getByRole("link", { name: "Open review in Agents" }).click();
    await page.waitForURL(url => url.pathname.endsWith("/agents") && url.searchParams.has("notice"));
    await page.reload({ waitUntil: "domcontentloaded" });
    const report = main.getByRole("region", { name: "Contract review runs" });
    await expect(report.getByText(/Completeness Review checked this draft/)).toBeVisible({ timeout: 60000 });
    await expect(report.getByText(/Findings only. Proposed wording omitted/)).toBeVisible();
    await expect(report.getByText(/Attempt 1 of 2/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const assignment = report.getByText("Assistant handoff", { exact: true });
    await assignment.focus();
    await assignment.press("Enter");
    await expect(report.getByText(/findings-drafting@1/)).toBeVisible();
    await expect(report.getByText(/completeness-critic@1/)).toBeVisible();
    expect(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await report.getByText("Review history", { exact: true }).click();
    await expect(report.getByText(/Draft checked against pinned evidence/)).toBeVisible();
    await expect(report.getByRole("button", { name: "Open saved report" })).toHaveCount(0);
    await report.getByRole("button", { name: "Save report to Matter" }).click();
    await expect(report.getByRole("button", { name: "Open saved report" })).toBeVisible({ timeout: 30000 });
    await expect(report.getByText(/Shared with Matter/)).toBeVisible();
});
