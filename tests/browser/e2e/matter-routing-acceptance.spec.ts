import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";

test("a live suggestion survives reload and opens only the selected Matter intake", async ({ page }) => {
    test.setTimeout(420_000);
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
    await page.goto(`/projects/${fixture.matterId}/assistant`, { waitUntil: "domcontentloaded" });
    const advisor = page.getByRole("region", { name: "Workflow suggestions" });
    await advisor.getByLabel("Describe one task").fill("Help me with the assignment described in this fact.");
    await advisor.getByRole("button", { name: "Choose a Matter memory line" }).click();
    await expect(advisor.getByRole("button", { name: "Suggest workflow" })).toBeDisabled();
    await advisor.getByRole("radio", { name: /compare the amended notice period/ }).check();
    await advisor.getByRole("button", { name: "Suggest workflow" }).click();
    await expect(advisor.getByRole("button", { name: "Stop suggestion" })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    const link = advisor.getByRole("link", { name: "Open notice review" });
    await expect(link).toBeVisible({ timeout: 90000 });
    await expect(advisor.getByLabel("Describe one task")).toHaveValue("");
    await expect(page).toHaveURL(new RegExp(`/projects/${fixture.matterId}/assistant$`));
    await advisor.getByText(/Run details/).click();
    await expect(advisor.getByText(/Matter memory revision .*line 1/)).toBeVisible();
    await expect(advisor.getByRole("radio")).toHaveCount(0);
    await expect(advisor.getByText(/input tokens.*output tokens/)).toBeVisible();
    await link.click();
    await expect(page.getByRole("region", { name: "Contract intake plan" })).toContainText("Choose a saved draft", { timeout: 60000 });
    await expect(page).toHaveURL(new RegExp(`/projects/${fixture.matterId}/drafts[?]intake=notice$`));
});
