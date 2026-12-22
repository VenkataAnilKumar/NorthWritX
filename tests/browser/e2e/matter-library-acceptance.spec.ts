import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";

test("install, configure and run a private notice preset through LexHub", async ({ page }) => {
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
    await expect(page).toHaveTitle("Matter Agents | NorthWrit");
    const primary = page.getByRole("navigation", { name: "Primary" });
    const main = page.getByRole("main");
    const link = (name: string) => main.getByRole("link", { name, exact: true });
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    await primary.getByRole("button", { name: "Agents", exact: true }).click();
    await expect(main.getByRole("region", { name: "Workspace overview" })).toBeVisible({ timeout: 60000 });
    await expect(main.locator(`a[href="/projects/${fixture.matterId}/agents?view=catalog"]`)).toBeVisible({ timeout: 60000 });
    await expect(page).toHaveTitle("Agents | NorthWrit");
    await expect(main.getByText("NorthWrit", { exact: true })).toBeVisible();
    const hub = primary.getByRole("button", { name: "LexHub" });
    await hub.focus();
    await hub.press("Enter");
    await expect(button("Install Contract Review")).toBeVisible({ timeout: 60000 });
    await expect(hub).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveTitle("LexHub | NorthWrit");
    await expect(main.getByText("NorthWrit", { exact: true })).toBeVisible();
    await expect(main.getByText("NorthWrit Official · contract-notice@1")).toBeVisible();
    const search = main.getByRole("searchbox");
    await search.fill("unavailable");
    await button("Clear search").click();
    await button("Install Contract Review").click();
    await link("Open My Agents").click();
    await link("Configure preset").click();
    await main.getByLabel("Preset name").fill("Supplier notice");
    await main.getByLabel("Minimum days above the ceiling").fill("3");
    await button("Test example").click();
    await expect(main.getByText(/Below the minimum/)).toBeVisible();
    await main.getByLabel("Minimum days above the ceiling").fill("2");
    await expect(button("Save private version")).toBeDisabled();
    await button("Test example").click();
    await expect(main.getByText(/would prepare a report/)).toBeVisible();
    await button("Save private version").click();
    await expect(main.getByText("Supplier notice · Version 1")).toBeVisible({ timeout: 30000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(main.getByText("Supplier notice · Version 1")).toBeVisible({ timeout: 60000 });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(main.getByText("NorthWrit", { exact: true })).toBeInViewport();
    expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await main.getByLabel("Completed review without a setup").selectOption({ index: 1 });
    await button("Copy to Matter draft").click();
    await expect(page).toHaveURL(url => url.pathname === "/projects/" + fixture.matterId + "/agents"
        && url.searchParams.has("source"), { timeout: 30000 });
    await expect(main.getByLabel("Agent name")).toHaveValue("Supplier notice", { timeout: 30000 });
    await expect(button("Enable for me")).toBeDisabled();
    await button("Test setup").click();
    await button("Enable for me").click();
    await button("Run privately").click();
    await expect(button("Save report to Matter")).toBeVisible({ timeout: 60000 });
    await page.setViewportSize({ width: 1440, height: 950 });
    const run = page.url();
    await primary.getByRole("button", { name: "Agents", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Agents sections" });
    await nav.getByRole("link", { name: "Approvals", exact: true }).click();
    await main.getByRole("link", { name: /Review decision/ }).click();
    await expect(page).toHaveURL(run, { timeout: 30000 });
    await button("Stop run").click();
    await expect(button("Stop run")).toHaveCount(0);
    await hub.click();
    await link("Installed").click();
    await button("Remove").click();
    await button("Confirm removal").click();
    await expect(main.getByText(/No installed agents yet/)).toBeVisible();
});
