import fs from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("matter research opens an exact historical passage after reload", async ({ page }) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(20_000);
    page.setDefaultNavigationTimeout(60_000);
    const fixture = JSON.parse(await fs.readFile(process.env.NORTHWRIT_ACCEPTANCE_MANIFEST!, "utf8")) as {
        matterId: string;
        unavailableMatterId: string;
        owner: { email: string; password: string };
    };
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.locator("#email").fill(fixture.owner.email);
    await page.locator("#password").fill(fixture.owner.password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });

    await page.goto(`/projects/${fixture.matterId}/overview`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Research", exact: true }).click();
    const research = page.getByRole("region", { name: "Matter research" });
    await expect(research.getByRole("heading", { name: "Research", exact: true })).toBeVisible();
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
    await page.getByLabel("As-of date").fill("2024-06-01");
    await page.getByRole("button", { name: "Find passage" }).click();
    const dateField = page.getByLabel("As-of date");
    await page.getByLabel("Research question").fill("Temporary unsaved question");
    await expect(dateField).toBeDisabled();
    await page.getByRole("button", { name: "Discard draft", exact: true }).click();
    const discard = page.getByRole("dialog", { name: "Discard this draft memo?" });
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByLabel("Research question")).toHaveValue("Temporary unsaved question");
    await expect(dateField).toBeDisabled();
    await page.getByRole("button", { name: "Discard draft", exact: true }).click();
    await discard.getByRole("button", { name: "Discard draft", exact: true }).click();
    await expect(page.getByLabel("Research question")).toHaveValue("");
    await expect(dateField).toBeEnabled();

    const question = "How can the buyer accept this synthetic offer?";
    const finding = "The 2024 fixture requires the offer to identify the receiving address.";
    await page.getByLabel("Research question").fill(question);
    await page.getByLabel("Finding").fill(finding);
    const sent = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/research/memos"));
    await page.getByRole("button", { name: "Save memo", exact: true }).click();
    const memoInput = (await sent).postDataJSON();
    await expect(page).toHaveURL(/memo=[0-9a-f-]+/);
    await expect(page.getByText(finding, { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: question })).toBeVisible();
    await expect(excerpt).toBeVisible();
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

    await page.goto(`/projects/${fixture.unavailableMatterId}/research`, { waitUntil: "domcontentloaded" });
    await expect(research.getByRole("status")).toHaveText("Research is unavailable for this Matter.");
    await expect(page.getByRole("button", { name: "Research", exact: true })).toHaveCount(0);
});
