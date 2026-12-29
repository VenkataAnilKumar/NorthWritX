import fs from "node:fs/promises";
import { test, expect, type Browser, type Page } from "@playwright/test";

type Person = { id: string; email: string; password: string };

/** Google Drive is a stand-in on this machine. This checks NorthWrit's journey, not Google's service. */
async function signIn(browser: Browser, person: Person, orgId: string) {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultNavigationTimeout(150_000);
    page.setDefaultTimeout(60_000);
    // Open the firm, not the reviewer's own workspace.
    await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), ["northwrit.activeWorkspace." + person.id, orgId]);
    await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/session"),
        page.goto("/login", { waitUntil: "load" }),
    ]);
    await page.locator("#email").fill(person.email);
    await page.locator("#password").fill(person.password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(url => url.pathname === "/assistant", { waitUntil: "domcontentloaded" });
    return page;
}
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(name + ".png") });

test("turn on Google Drive filing, approve the exact copy and recover from a lost answer", async ({ browser }) => {
    test.setTimeout(420_000);
    const fixture = JSON.parse(await fs.readFile(process.env.NORTHWRIT_ACCEPTANCE_MANIFEST!, "utf8"));

    const reviewer = await signIn(browser, fixture.reviewer, fixture.orgId);
    const main = reviewer.getByRole("main");
    await reviewer.goto("/agents?view=approvals", { waitUntil: "domcontentloaded" });
    const filing = main.getByRole("region", { name: "File to Google Drive" });
    await expect(filing.getByText(/An administrator needs to allow/)).toBeVisible();
    await expect(filing.getByRole("button", { name: /^Choose a folder/ })).toHaveCount(0);

    const admin = await signIn(browser, fixture.administrator, fixture.orgId);
    await admin.goto("/lexhub", { waitUntil: "domcontentloaded" });
    await admin.getByRole("navigation", { name: "LexHub sections" }).getByRole("link", { name: "Apps", exact: true }).click();
    await admin.getByRole("main").getByRole("link", { name: "Google Drive", exact: true }).click();
    const app = admin.getByRole("article", { name: "Google Drive" });
    await expect(app.getByText("Connect your own Google account to file reports.")).toBeVisible();
    await app.getByRole("button", { name: "Needs approval" }).click();
    await expect(app.getByText(/Last changed by/)).toBeVisible();
    await shot(admin, "app-administrator");

    await filing.getByRole("link", { name: "LexHub" }).click();
    const listing = main.getByRole("article", { name: "Google Drive" });
    await expect(listing.getByText("reviewer@example.test")).toBeVisible();
    await expect(listing.getByRole("button", { name: "Off", exact: true })).toBeDisabled();
    await shot(reviewer, "app-reviewer");
    await reviewer.getByRole("navigation", { name: "LexHub sections" }).getByRole("link", { name: "Connected Apps" }).click();
    await expect(main.getByText("reviewer@example.test")).toBeVisible();
    await shot(reviewer, "connected-apps");
    await reviewer.goBack();
    await listing.getByRole("link", { name: "File a report" }).click();

    await filing.getByRole("button", { name: /^Choose a folder/ }).click();
    const folders = filing.getByRole("radiogroup", { name: "Folders in reviewer@example.test" });
    await folders.getByText("Client file", { exact: true }).click();
    await expect(folders.getByText("Who can open files here: You, client@example.test (can view)")).toBeVisible();
    await shot(reviewer, "filing-folder");
    await filing.getByRole("button", { name: "Review filing" }).click();
    const review = filing.getByRole("article", { name: /^File .+\?$|^Send the same file again\?$/ });
    await expect(review.getByText("Client file", { exact: true })).toBeVisible();
    await expect(review.getByText(/^[a-f0-9]{64}$/)).toBeVisible();
    await review.scrollIntoViewIfNeeded();
    await shot(reviewer, "filing-review");

    // The first upload is lost. The review survives a reload, and nothing is resent without a new approval.
    await reviewer.reload({ waitUntil: "domcontentloaded" });
    await expect(review.getByRole("button", { name: "Submit" })).toBeDisabled();
    await review.getByText("Approve and file in Client file").click();
    await review.getByRole("button", { name: "Submit" }).click();
    await expect(filing.getByText(/may or may not be there/)).toBeVisible();
    await shot(reviewer, "filing-unconfirmed");
    await filing.getByRole("button", { name: "Check Google Drive" }).click();
    await expect(filing.getByText("Google Drive has no copy of this report.")).toBeVisible();
    await filing.getByRole("button", { name: "Review and send again" }).click();
    await expect(review.getByText("Send the same file again?")).toBeVisible();
    await expect(review.getByRole("button", { name: "Submit" })).toBeDisabled();
    await review.getByText("Approve and file in Client file").click();
    await review.getByRole("button", { name: "Submit" }).click();
    await expect(filing.getByText(/^Filed in Client file/)).toBeVisible();
    await expect(filing.getByRole("link", { name: "Open in Google Drive" })).toHaveAttribute("href", /^https:\/\/drive\.google\.com\//);
    await expect(filing.getByRole("button", { name: /^Choose a folder/ })).toHaveCount(0);
    await filing.getByText("Filing history").click();
    await filing.scrollIntoViewIfNeeded();
    await shot(reviewer, "filing-done");

    await reviewer.setViewportSize({ width: 390, height: 844 });
    expect(await main.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await shot(reviewer, "filing-phone");
});
