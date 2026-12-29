import fs from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";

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
    const inboxEnabled = process.env.NEXT_PUBLIC_AGENT_INBOX === "1";
    const catalogEnabled = process.env.NEXT_PUBLIC_LEXHUB_CATALOG === "1";
    // With the switch on, the main sidebar shows the sections in place of its menu.
    const nav = page.getByRole("navigation", { name: "Agents sections" });
    const back = page.getByRole("link", { name: "Back to main menu" });
    // With the switch on, the Builder shows one page of settings at a time.
    async function openBuilderPage(name: string, target: Page = page) {
        if (!inboxEnabled) return;
        const picker = target.getByRole("combobox", { name: "Builder page" });
        if (await picker.isVisible()) await picker.selectOption({ label: name });
        else await target.getByRole("navigation", { name: "Agents sections" }).getByRole("link", { name, exact: true }).click();
        await expect(target.getByRole("heading", { name, exact: true, level: 2 })).toBeVisible();
    }
    async function openMainMenu() {
        if (!inboxEnabled) return;
        await back.click();
        await expect(page).toHaveURL(url => url.pathname === "/assistant");
        await expect(primary).toBeVisible();
        await expect(nav).toHaveCount(0);
    }
    const inbox = main.getByRole("region", { name: "Agent Inbox" });
    if (inboxEnabled) {
        await expect(inbox).toBeVisible();
        await expect(primary).toBeHidden();
        await button("New task").click();
    }
    await expect(main.getByRole("region", { name: "Workspace overview" })).toBeVisible({ timeout: 60000 });
    await expect(main.locator(`a[href="/projects/${fixture.matterId}/agents?view=catalog"]`)).toBeVisible({ timeout: 60000 });
    await expect(page).toHaveTitle("Agents | NorthWrit");
    await expect(main.getByText("NorthWrit", { exact: true })).toBeVisible();
    const taskBox = main.getByRole("textbox", { name: "Describe your task" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(taskBox).toBeInViewport();
    await expect(button("Review task")).toBeInViewport();
    expect(await main.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await taskBox.fill("/");
    await taskBox.press("ArrowDown");
    const noticeSkill = main.getByRole("button", { name: /Notice period comparison/ });
    await expect(noticeSkill).toBeFocused();
    await noticeSkill.press("Enter");
    await expect(taskBox).toBeFocused();
    await expect(taskBox).toHaveValue("Notice period comparison");
    await main.getByRole("button", { name: "Choose a Matter" }).click();
    await button("Use this Matter").first().click();
    await button("Review task").click();
    await expect(link("Continue to Contract Review")).toHaveAttribute("href", /\/drafts\?intake=notice$/);
    await button("Close task options").click();
    await page.setViewportSize({ width: 390, height: 844 });
    const auditTask = "Check the audit rights in the agreement.";
    await taskBox.fill(auditTask);
    await button("Review task").click();
    await expect(link("Continue to Contract Review")).toHaveCount(0);
    await expect(link("open Assistant")).toHaveAttribute("href", "/assistant");
    await button("Compare notice periods").press("Enter");
    await expect(taskBox).toHaveValue(auditTask);
    await expect(taskBox).toBeFocused();
    await taskBox.fill("Compare the notice periods and email the supplier.");
    await button("Review task").click();
    await expect(link("Continue to Contract Review")).toHaveCount(0);
    await button("Compare notice periods only").click();
    await button("Review task").click();
    await expect(link("Continue to Contract Review")).toHaveAttribute("href", /drafts\?intake=notice$/);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(main.locator(`a[href="/projects/${fixture.matterId}/agents?view=catalog"]`)).toBeVisible();
    await button("New task").click();
    await expect(taskBox).toHaveValue("");
    await nav.getByRole("link", { name: "Resources" }).click();
    const skillSearch = main.getByRole("searchbox", { name: "Search skills and procedures" });
    await skillSearch.fill("pinned excerpts");
    await expect(main.getByRole("heading", { name: "Notice period comparison" })).toBeVisible();
    await expect(link("Choose a Matter")).toHaveAttribute("href", "/agents?view=overview&start=contract");
    await nav.getByRole("link", { name: inboxEnabled ? "Legal Teams" : "Teams" }).click();
    const members = main.getByRole("navigation", { name: "Team members" });
    if (inboxEnabled) {
        const list = main.getByRole("region", { name: "Members" });
        await expect(list.getByRole("listitem")).toHaveCount(6);
        await list.getByRole("link", { name: "Work Product Drafting" }).press("Enter");
        await expect(main.getByRole("heading", { name: "Work Product Drafting", level: 2 })).toBeFocused();
    }
    await main.getByLabel("Drafting specialist").selectOption("findings-drafting@1");
    if (inboxEnabled) await members.getByRole("link", { name: "Term Review" }).click();
    await main.getByLabel("Review specialist").selectOption("completeness-critic@1");
    if (inboxEnabled) {
        await expect(page).toHaveURL(/view=teams&tab=critic&team=findings-complete-3$/);
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(main.getByLabel("Review specialist")).toHaveValue("completeness-critic@1");
        for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            for (const name of ["Team settings", "Master Agent", "Evidence Review", "Contract Review", "Findings Drafting", "Completeness Review"]) {
                const tab = members.getByRole("link", { name, exact: true });
                await tab.click();
                await expect(tab).toHaveAttribute("aria-current", "page");
                await expect(tab).toBeInViewport({ ratio: 0.99 });
                expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            }
            await page.screenshot({ path: test.info().outputPath("agent-team-member-" + width + ".png"), animations: "disabled" });
            await members.getByRole("link", { name: "Team settings" }).click();
            await expect(main.getByRole("heading", { name: "Contract Review team" })).toBeVisible();
            await page.screenshot({ path: test.info().outputPath("agent-team-" + width + ".png"), animations: "disabled" });
        }
        await button("Choose a Matter").click();
        await expect(main.getByRole("region", { name: "Start with this team" })).toBeFocused();
    }
    await main.getByLabel("Maximum preparation attempts").selectOption("2");
    const sequence = main.getByRole("region", { name: inboxEnabled ? "Members" : "Review sequence" });
    await expect(sequence.getByText("Findings Drafting")).toBeVisible();
    await expect(sequence.getByText("Completeness Review")).toBeVisible();
    await expect(main.locator(`a[href="/projects/${fixture.matterId}/drafts?intake=notice&team=findings-complete-2"]`)).toBeVisible({ timeout: 60000 });
    await openMainMenu();
    const hub = primary.getByRole("button", { name: "LexHub" });
    await hub.focus();
    await hub.press("Enter");
    await expect(button("Add to My Agents · Contract Review")).toBeVisible({ timeout: 60000 });
    await expect(page).toHaveTitle("LexHub | NorthWrit");
    await expect(main.getByText("NorthWrit", { exact: true })).toBeVisible();
    const catalogNav = page.getByRole("navigation", { name: "LexHub sections" });
    const listingTitle = (name: string) => main.getByRole("heading", { name, exact: true, level: 2 });
    if (catalogEnabled) {
        await expect(primary).toBeHidden();
        await expect(catalogNav.getByRole("link", { name: "Agents", exact: true })).toBeFocused();
        await expect(catalogNav.getByRole("link")).toHaveText(["Agents", "Legal Skills", "Installed"]);
        await expect(main.getByText("Research Memo")).toHaveCount(0);
        const capture = async (name: string) => {
            for (const width of [320, 390, 1440]) {
                await page.setViewportSize({ width, height: 900 });
                expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
                await page.screenshot({ path: test.info().outputPath("agent-lexhub-" + name + "-" + width + ".png"), animations: "disabled" });
            }
        };
        await capture("agents");
        // A listing outside the pilot says nothing about itself.
        await page.goto("/lexhub?view=agents&item=research-ai%401", { waitUntil: "domcontentloaded" });
        await expect(listingTitle("This listing isn’t available")).toBeVisible({ timeout: 60000 });
        await expect(main.getByText(/Research|Ontario/)).toHaveCount(0);
        await capture("restricted");
        await catalogNav.getByRole("link", { name: "Legal Skills" }).click();
        await expect(listingTitle("Legal Skills")).toBeVisible();
        await capture("skills");
        await link("Notice period comparison").press("Enter");
        await expect(listingTitle("Notice period comparison")).toBeFocused();
        await expect(main.getByRole("button", { name: /Add/ })).toHaveCount(0);
        await capture("skill");
        await link("Contract Review").press("Enter");
        await capture("agent");
        await expect(listingTitle("Contract Review")).toBeFocused();
        await expect(main.getByText("contract-notice@1", { exact: true })).toBeVisible();
    } else {
        await expect(hub).toHaveAttribute("aria-current", "page");
        await expect(main.getByText("NorthWrit Official · contract-notice@1")).toBeVisible();
    }
    const example = main.getByRole("region", { name: "Notice comparison example" });
    await expect(example.getByRole("heading")).toHaveText("Notice exceeds the limit by 2 days");
    const amendment = example.locator("summary").filter({ hasText: "Amendment §2" });
    await amendment.press("Enter");
    await expect(example.locator("mark:visible")).toHaveText("47 days");
    await amendment.press("Space");
    await expect(amendment).toBeFocused();
    await expect(example.locator("mark:visible")).toHaveCount(0);
    if (catalogEnabled) await main.getByRole("link", { name: "Agents", exact: true }).click();
    const search = main.getByRole("searchbox");
    await search.fill("unavailable");
    await button("Clear search").click();
    await expect(search).toBeFocused();
    await button("Add to My Agents · Contract Review").click();
    if (catalogEnabled) {
        // Adding from the list opens the agent's page.
        await expect(listingTitle("Contract Review")).toBeFocused();
        await expect(main.getByText("Default setup")).toBeVisible();
        await expect(link("Choose a Matter")).toHaveAttribute("href", "/agents?view=overview&start=contract");
    }
    await link("Open My Agents").click();
    if (inboxEnabled) {
        const display = main.getByRole("group", { name: "Agent directory display" });
        await expect(display.getByRole("button", { name: "Cards" })).toHaveAttribute("aria-pressed", "true");
        await main.getByRole("searchbox").fill("contractreview");
        await expect(link("Choose a Matter")).toHaveAttribute("href", "/agents?view=overview&start=contract");
        await button("Clear search").click();
        for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            for (const mode of ["Cards", "List"]) {
                const option = display.getByRole("button", { name: mode });
                await option.press("Enter");
                await expect(option).toHaveAttribute("aria-pressed", "true");
                await expect(link("Configure preset")).toHaveAttribute("href", "/agents?view=builder");
                expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
                await page.screenshot({ path: test.info().outputPath("agent-directory-" + mode + "-" + width + ".png"), animations: "disabled" });
            }
        }
    }
    await link("Configure preset").click();
    await main.getByLabel("Preset name").fill("Supplier notice");
    const note = "Confirm the supplier notice address.";
    await main.getByLabel("Private reviewer instructions").fill(note);
    await page.setViewportSize({ width: 390, height: 844 });
    let libraryWrites = 0;
    let sentDescription = false;
    page.on("request", request => {
        if (request.method() !== "POST") return;
        if (new URL(request.url()).pathname === "/api/agent-library") libraryWrites++;
        if (/Flag supplier notice periods|Email the supplier|above the playbook limit/i.test(request.postData() ?? "")) {
            sentDescription = true;
        }
    });
    const task = main.getByRole("textbox", { name: "Describe a notice review" });
    const minimum = main.getByLabel("Minimum days above the ceiling");
    if (inboxEnabled) await expect(task).toBeVisible();
    else {
        await expect(task).toBeHidden();
        await button("Describe changes").click();
    }
    await task.fill("Show findings only. Email the supplier.");
    await button("Review setup").click();
    await expect(main.getByRole("heading", { name: "Clarify your request" })).toBeFocused();
    await expect(button("Apply changes")).toHaveCount(0);
    await expect(main.getByLabel("Drafting specialist")).toHaveValue("work-product-drafting@1");
    await button("Cancel preview").click();
    await expect(task).toBeFocused();
    await task.fill("");
    if (inboxEnabled) {
        const assistant = main.getByRole("region", { name: "Notice setup assistant" });
        const example = assistant.getByRole("button", { name: /^Flag supplier exceptions/ });
        for (const width of [1440, 320, 390]) {
            await page.setViewportSize({ width, height: 1000 });
            await expect(example).toBeVisible();
            await expect(assistant.getByRole("button", { name: /^Compare every amendment/ })).toBeVisible();
            expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
            await assistant.evaluate(el => el.scrollIntoView({ block: "center" }));
            await page.screenshot({ path: test.info().outputPath("agent-builder-" + width + ".png"), animations: "disabled" });
        }
        await example.press("Enter");
        await expect(task).toBeFocused();
        await expect(task).toHaveValue(/^Flag supplier notice periods/);
        await expect(example).toHaveCount(0);
        await expect(main.getByLabel("Drafting specialist")).toHaveValue("work-product-drafting@1");
        expect(libraryWrites).toBe(0);
        expect(sentDescription).toBe(false);
        await page.setViewportSize({ width: 390, height: 844 });
    } else {
        await button("Use example").click();
    }
    await button("Review setup").press("Enter");
    await expect(main.getByRole("heading", { name: "Proposed settings" })).toBeFocused();
    if (inboxEnabled) await expect(minimum).toBeDisabled();
    else await expect(minimum).toHaveCount(0);
    expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.keyboard.press("Tab");
    await expect(button("Apply changes")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(inboxEnabled ? main.getByRole("heading", { name: "Instructions" }) : main.getByLabel("Preset name")).toBeFocused();
    await expect(minimum).toHaveValue("2");
    await expect(main.getByLabel("Drafting specialist")).toHaveValue("findings-drafting@1");
    await expect(main.getByLabel("Private reviewer instructions")).toHaveValue(note);
    await page.setViewportSize({ width: 1440, height: 900 });
    if (inboxEnabled) {
        for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            for (const name of ["Visual Builder", "Instructions", "Knowledge", "Skills", "Tools", "Guardrails", "Test & Save", "Versions"]) {
                await openBuilderPage(name);
                expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
                await page.screenshot({ path: test.info().outputPath("agent-page-" + name.split(" ")[0] + "-" + width + ".png"), animations: "disabled" });
            }
        }
    }
    // Select a step on the canvas by keyboard and by touch-sized layout, then edit it beside the canvas.
    const canvas = main.getByRole("group", { name: "Contract Review steps" });
    if (inboxEnabled) {
        await openBuilderPage("Visual Builder");
        await expect(canvas.locator("button[aria-pressed]")).toHaveCount(7);
        await expect(canvas.locator(".react-flow__edge-path")).toHaveCount(7);
        await canvas.getByRole("button", { name: /Report rule/ }).press("Enter");
        const panel = main.getByRole("region", { name: "Report rule" });
        await expect(panel.getByRole("heading")).toBeFocused();
        await minimum.fill("4");
        await expect(canvas.getByText("Under 4 days above limit")).toBeVisible();
        await page.screenshot({ path: test.info().outputPath("agent-canvas-step-1440.png"), animations: "disabled" });
        await minimum.fill("2");
        await panel.getByRole("button", { name: "Close step" }).press("Enter");
        await expect(canvas.getByRole("button", { name: /Report rule/ })).toBeFocused();
        await page.setViewportSize({ width: 390, height: 844 });
        await canvas.getByRole("button", { name: /Findings Drafting/ }).click();
        await expect(main.getByRole("region", { name: "Findings Drafting" }).getByRole("heading")).toBeInViewport();
        await page.screenshot({ path: test.info().outputPath("agent-canvas-step-390.png"), animations: "disabled" });
        await button("Close step").click();
        await page.setViewportSize({ width: 1440, height: 900 });
    }
    await openBuilderPage("Skills");
    await main.getByLabel("Review specialist").selectOption("completeness-critic@1");
    await openBuilderPage("Guardrails");
    await main.getByLabel("Maximum preparation attempts").selectOption("2");
    await expect(main.getByText("Unsaved changes", { exact: true })).toBeVisible();
    expect(libraryWrites).toBe(0);
    await openBuilderPage("Test & Save");
    await button("Save private draft").click();
    await expect(main.getByText(/Private draft saved.*Test the example/)).toBeVisible({ timeout: 30000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(main.getByLabel("Private reviewer instructions")).toHaveValue(note, { timeout: 60000 });
    await expect(main.getByLabel("Include change from the original notice period")).toBeChecked();
    await expect(main.getByLabel("Review specialist")).toHaveValue("completeness-critic@1");

    // Two signed-in tabs in the same browser context share one private draft.
    const other = await page.context().newPage();
    try {
        await other.goto(page.url(), { waitUntil: "domcontentloaded" });
        const second = other.getByRole("main");
        const otherMinimum = second.getByLabel("Minimum days above the ceiling");
        const otherNote = second.getByLabel("Private reviewer instructions");
        const testOther = second.getByRole("button", { name: "Test example", exact: true });
        await expect(otherMinimum).toHaveValue("2", { timeout: 60000 });
        await page.setViewportSize({ width: 390, height: 844 });
        await openBuilderPage("Guardrails");
        await minimum.fill("3");
        await openBuilderPage("Guardrails", other);
        await otherMinimum.fill("1");
        await openBuilderPage("Instructions", other);
        await otherNote.fill("Confirm the recipient in the amendment.");
        await openBuilderPage("Test & Save", other);
        await testOther.click();
        await expect(second.getByRole("button", { name: "Save private version" })).toBeEnabled();
        const comparison = main.getByRole("region", { name: "Draft recovery" });
        const stale = page.waitForResponse(r => r.url().includes("/api/agent-library?") && r.status() === 409);
        await openBuilderPage("Test & Save");
        await button("Test example").click();
        await stale;
        await expect(comparison.getByText("Confirm the recipient in the amendment.")).toBeVisible();
        await expect(comparison.getByText(note)).toHaveCount(2);
        expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await comparison.getByRole("checkbox", { name: /Keep my minimum/ }).press("Space");
        const before = libraryWrites;
        await button("Reapply selected edits").press("Enter");
        await expect(minimum).toHaveValue("3");
        await expect(main.getByLabel("Private reviewer instructions")).toHaveValue("Confirm the recipient in the amendment.");
        await expect(button("Save private version")).toBeDisabled();
        expect(libraryWrites).toBe(before);

        // Change the baseline again before this tab retests its reapplied edit.
        await openBuilderPage("Guardrails", other);
        await otherMinimum.fill("2");
        await openBuilderPage("Instructions", other);
        await otherNote.fill(note);
        await openBuilderPage("Test & Save", other);
        await testOther.click();
        await expect(second.getByRole("button", { name: "Save private version" })).toBeEnabled();
        await button("Test example").click();
        await button("Use latest").click();
        await button("Cancel").click();
        await expect(comparison.getByText("3", { exact: true })).toBeVisible();
        await button("Use latest").click();
        await button("Discard my edits").click();
        await expect(minimum).toHaveValue("2");
        await expect(main.getByLabel("Private reviewer instructions")).toHaveValue(note);
    } finally {
        await other.close();
    }

    // Commit a real test on the server, then drop its response. The client
    // must reconcile the new draft ID without repeating the write.
    await page.setViewportSize({ width: 1440, height: 900 });
    const beforeLoss = libraryWrites;
    let committed = false;
    await page.route("**/api/agent-library?**", async route => {
        const response = await route.fetch();
        committed = route.request().method() === "POST" && response.ok();
        await route.abort("failed");
    }, { times: 1 });
    await button("Test example").click();
    await button("Open latest settings").click();
    expect(committed).toBe(true);
    expect(libraryWrites).toBe(beforeLoss + 1);
    await expect(button("Save private version")).toBeEnabled();
    if (!await task.isVisible()) await button("Describe changes").click();
    await task.fill("At least 4 days above the playbook limit.");
    await button("Review setup").click();
    const proposed = main.getByLabel("Proposed minimum days above the limit");
    await expect(proposed).toHaveValue("4");
    await proposed.fill("3");
    await expect(main.getByText("Manually adjusted")).toBeVisible();
    if (inboxEnabled) await expect(minimum).toBeDisabled();
    else await expect(minimum).toHaveCount(0);
    await button("Apply changes").click();
    await expect(minimum).toHaveValue("3");
    await expect(button("Save private version")).toBeDisabled();
    await expect(main.getByText(/would prepare a report/)).toHaveCount(0);
    await button("Test example").click();
    await expect(main.getByText(/Below the minimum/)).toBeVisible();
    await openBuilderPage("Guardrails");
    await minimum.fill("2");
    await openBuilderPage("Test & Save");
    await expect(button("Save private version")).toBeDisabled();
    await button("Test example").click();
    await expect(main.getByText(/would prepare a report/)).toBeVisible();
    await expect(main.getByText("Change from original (days) · 17")).toBeVisible();
    if (inboxEnabled) {
        await openBuilderPage("Visual Builder");
        await expect(main.getByText(/last sample test, which would prepare a report/)).toBeVisible();
        await expect(canvas.locator("button[data-on-path=true]")).toHaveCount(7);
        await page.screenshot({ path: test.info().outputPath("agent-canvas-passed-1440.png"), animations: "disabled" });
        await openBuilderPage("Test & Save");
    }
    await main.getByLabel("A schedule is missing").check();
    await expect(button("Save private version")).toBeDisabled();
    await button("Test example").click();
    await expect(main.getByText(/stopped at the missing schedule/)).toBeVisible();
    if (inboxEnabled) {
        await openBuilderPage("Visual Builder");
        await expect(canvas.locator("button[data-on-path=true]")).toHaveCount(4);
        await expect(canvas.locator("div[data-on-path=true]", { hasText: "No report" })).toBeVisible();
        await page.screenshot({ path: test.info().outputPath("agent-canvas-stopped-1440.png"), animations: "disabled" });
        await openBuilderPage("Test & Save");
    }
    await expect(button("Save private version")).toBeDisabled();
    await main.getByLabel("A schedule is missing").uncheck();
    await button("Test example").click();
    await expect(main.getByText(/would prepare a report/)).toBeVisible();
    await button("Save private version").click();
    await expect(main.getByText("Supplier notice · Version 1")).toBeVisible({ timeout: 30000 });
    expect(libraryWrites).toBeGreaterThan(0);
    expect(sentDescription).toBe(false);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(main.getByText("Supplier notice · Version 1")).toBeVisible({ timeout: 60000 });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(main.getByText("NorthWrit", { exact: true })).toBeInViewport();
    expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const source = main.getByLabel("Review without a setup");
    await source.selectOption({ index: 1 });
    await expect(main.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
    await expect(main.getByText(/The report stays private/)).toBeVisible();
    await button("Cancel copy").click();
    await expect(source).toHaveValue("");
    await source.selectOption({ index: 1 });
    await button("Copy to Matter draft").click();
    await expect(page).toHaveURL(url => url.pathname === "/projects/" + fixture.matterId + "/agents"
        && url.searchParams.has("source"), { timeout: 30000 });
    await expect(main.getByLabel("Agent name")).toHaveValue("Supplier notice", { timeout: 30000 });
    await expect(button("Enable for me")).toBeDisabled();
    await expect(main.getByText("Copied workflow · Version 1")).toBeVisible();
    const original = await link("Inspect private review").getAttribute("href");
    expect(original).toBeTruthy();
    await button("Test setup").click();
    await button("Enable for me").click();
    await button("Run privately").click();
    await expect(button("Save report to Matter")).toBeVisible({ timeout: 60000 });
    await expect(main.getByText(note, { exact: true })).toBeVisible();
    await expect(main.getByText(/Change from original .days. · 17/)).toBeVisible();
    await expect(main.getByText(/Findings only. Proposed wording omitted/)).toBeVisible();
    await expect(main.getByText(/Attempt 1 of 2/)).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 950 });
    const run = page.url();
    // The copy and the new run left both sharing decisions pending.
    await page.goto(original!, { waitUntil: "domcontentloaded" });
    await expect(button("Save report to Matter")).toBeVisible();
    if (inboxEnabled) {
        // Withdraw Contract Review while this report waits, then restore it inside the review window.
        const sections = page.getByRole("navigation", { name: "Agents sections" });
        const permit = main.getByRole("switch", { name: "Allow Notice period comparison" });
        // Use links and Back. Repeated full reloads reach the API request limit.
        const openPermissions = async () => {
            await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Agents", exact: true }).click();
            await sections.getByRole("link", { name: "Permissions" }).click();
            await expect(permit).toBeVisible({ timeout: 60000 });
        };
        const backToReview = async () => {
            await page.goBack();
            await expect(page).not.toHaveURL(/view=permissions/);
            await page.goBack();
            await expect(page).toHaveURL(original!);
        };
        await openPermissions();
        await permit.press("Space");
        await expect(permit).not.toBeChecked();
        await expect(main.getByText("No one can start, test or share a Contract Review.")).toBeVisible();
        for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 950 });
            expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await page.screenshot({ path: test.info().outputPath("agent-permissions-" + width + ".png"), animations: "disabled" });
        }
        await button("Save permissions").click();
        await expect(main.getByText("Permissions saved.")).toBeVisible();
        await expect(main.getByText("Withdrew Notice period comparison.")).toBeVisible();
        await page.screenshot({ path: test.info().outputPath("agent-permissions-saved.png"), animations: "disabled" });
        await backToReview();
        await expect(main.getByText(/An administrator has withdrawn part of this review/)).toBeVisible({ timeout: 60000 });
        await expect(button("Save report to Matter")).toHaveCount(0);
        await expect(main.getByRole("region", { name: "Private report" })).toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath("agent-withdrawn-review.png"), animations: "disabled" });
        await openPermissions();
        await expect(permit).not.toBeChecked();
        await permit.click();
        await button("Save permissions").click();
        await expect(main.getByText("Restored Notice period comparison.")).toBeVisible();
        await backToReview();
        // Withdraw one optional tool. The waiting report does not use it, so it stays available.
        const tool = main.getByRole("switch", { name: "Allow Change from the original period" });
        await openPermissions();
        await tool.click();
        await button("Save permissions").click();
        await expect(main.getByText("Withdrew Change from the original period.")).toBeVisible();
        await sections.getByRole("link", { name: "Agent Builder" }).click();
        await openBuilderPage("Tools");
        const include = main.getByRole("switch", { name: "Include change from the original notice period" });
        await expect(include).toBeChecked();
        await expect(main.getByText(/Turn it off to continue/)).toBeVisible();
        await page.screenshot({ path: test.info().outputPath("agent-tool-withdrawn.png"), animations: "disabled" });
        await include.press("Space");
        await expect(include).toBeDisabled();
        await sections.getByRole("link", { name: "Permissions" }).click();
        await expect(tool).not.toBeChecked();
        await tool.click();
        await button("Save permissions").click();
        await expect(main.getByText("Restored Change from the original period.")).toBeVisible();
        // Suspend the version behind the private run, then resume it and open the same report.
        await sections.getByRole("link", { name: "Agent Builder" }).click();
        await openBuilderPage("Versions");
        await button("Suspend version 1").click();
        await expect(button("Suspend version")).toBeDisabled();
        await main.getByLabel("Reason").fill("Checking the ceiling");
        await main.getByLabel("Reason").press("Enter");
        await expect(main.getByText("Version 1 suspended")).toBeVisible();
        await expect(main.getByText("Checking the ceiling")).toBeVisible();
        await page.screenshot({ path: test.info().outputPath("agent-versions-suspended.png"), animations: "disabled" });
        const openRun = async (href: string) => {
            await sections.getByRole("link", { name: "Tasks & Runs" }).click();
            const { pathname, search } = new URL(href, page.url());
            await main.locator(`a[href="${pathname + search}"]`).first().click();
            await expect(page).toHaveURL(url => url.pathname + url.search === pathname + search, { timeout: 30000 });
        };
        await openRun(run);
        await expect(main.getByText(/You suspended the version that started this review/)).toBeVisible({ timeout: 60000 });
        await expect(button("Save report to Matter")).toHaveCount(0);
        await main.getByRole("link", { name: "Agent Builder", exact: true }).click();
        await button("Resume version 1").click();
        await button("Resume version").click();
        await expect(main.getByText("Version 1 resumed")).toBeVisible();
        await openRun(run);
        await expect(button("Save report to Matter")).toBeVisible({ timeout: 60000 });
        await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Agents", exact: true }).click();
        const fits = async (name: string) => {
            for (const width of [320, 390, 1440]) {
                await page.setViewportSize({ width, height: 950 });
                expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
                await page.screenshot({ path: test.info().outputPath(name + "-" + width + ".png"), animations: "disabled" });
            }
        };
        // Share the version with the firm. The same person administers this workspace, so they also approve it.
        await sections.getByRole("link", { name: "Agent Builder" }).click();
        await openBuilderPage("Versions");
        await button("Share version 1 with your firm").click();
        await main.getByLabel("What it is for").fill("Checks supplier notice periods against the playbook.");
        await button("Send for approval").click();
        await expect(main.getByText("Waiting for approval")).toBeVisible();
        await fits("agent-share");
        await sections.getByRole("link", { name: "Permissions" }).click();
        const shared = main.getByRole("region", { name: "Shared setups" });
        await expect(shared.getByText("Checks supplier notice periods against the playbook.")).toBeVisible();
        await expect(shared.getByText(note)).toHaveCount(0);
        await shared.scrollIntoViewIfNeeded();
        await fits("agent-shared-review");
        await shared.getByRole("button", { name: /^Approve/ }).click();
        await expect(main.getByText("Decision saved.")).toBeVisible();
        await sections.getByRole("link", { name: "My Agents" }).click();
        const firm = main.getByRole("region", { name: "From your firm" });
        await expect(firm.getByText("Shared by you")).toBeVisible();
        await firm.scrollIntoViewIfNeeded();
        await fits("agent-firm-setups");
        await sections.getByRole("link", { name: "Permissions" }).click();
        await shared.getByRole("button", { name: /^Withdraw/ }).click();
        await shared.getByLabel("Reason").fill("Replaced by a newer check");
        await shared.getByRole("button", { name: "Withdraw setup" }).press("Enter");
        await expect(shared.getByText(/Withdrawn · .*Replaced by a newer check/)).toBeVisible();

        // Schedule the enabled setup, then pause and delete the schedule. Its reviews are not affected.
        await sections.getByRole("link", { name: "Tasks & Runs" }).click();
        const schedules = main.getByRole("region", { name: "Schedules" });
        await schedules.getByRole("button", { name: "Add schedule" }).click();
        await schedules.getByLabel("Frequency").selectOption("weekly");
        await schedules.getByLabel("Weekday").selectOption("5");
        await schedules.getByLabel("Time", { exact: true }).fill("09:30");
        await schedules.getByLabel("Time zone").selectOption("America/Toronto");
        await schedules.scrollIntoViewIfNeeded();
        await fits("agent-schedule-form");
        await schedules.getByRole("button", { name: "Save schedule" }).click();
        await expect(schedules.getByText("Every Friday at 09:30 · America/Toronto")).toBeVisible();
        await expect(schedules.getByText(/^Next Fri.*9:30/)).toBeVisible();
        await fits("agent-schedules");
        await schedules.getByRole("button", { name: /^Pause/ }).click();
        await expect(schedules.getByText("Paused by you.")).toBeVisible();
        await schedules.getByRole("button", { name: /^Delete/ }).click();
        await schedules.getByRole("button", { name: "Confirm delete" }).press("Enter");
        await expect(schedules.getByText("Nothing is scheduled.")).toBeVisible();
        await openRun(original!);
        await expect(button("Save report to Matter")).toBeVisible({ timeout: 60000 });
    }
    await button("Stop run").click();
    await expect(main.getByText(/Stopped · Attempt/)).toBeVisible();
    const matterNav = main.getByRole("navigation", { name: "Agents", exact: true });
    await matterNav.getByRole("link", { name: "Approvals" }).click();
    await main.getByRole("link", { name: /Review sharing/ }).click();
    await expect(page).toHaveURL(run, { timeout: 30000 });

    const dialog = page.getByRole("dialog", { name: "Agent activity" });
    async function openActivity(destination: "Assistant" | "Workflows") {
        // Both pages have the same trigger. Wait for the new route before
        // trying to open it, or Enter can reach the outgoing page instead.
        const destinationButton = primary.getByRole("button", { name: destination, exact: true });
        await destinationButton.click();
        await page.waitForURL(url => url.pathname === "/" + destination.toLowerCase(), { waitUntil: "domcontentloaded" });
        await expect(destinationButton).toHaveAttribute("aria-current", "page");
        const trigger = button("Agent activity");
        await trigger.focus();
        await trigger.press("Enter");
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Approvals" }).click();
    }
    for (const destination of ["Assistant", "Workflows"] as const) {
        await openActivity(destination);
        const decision = dialog.getByRole("link", { name: /Review decision/ });
        await expect(decision).toBeVisible();
        if (destination === "Workflows") {
            await page.context().setOffline(true);
            try {
                await dialog.getByRole("button", { name: "Refresh activity" }).click();
                await expect(dialog.getByRole("alert")).toBeVisible({ timeout: 15000 });
                await expect(decision).toHaveCount(0);
            } finally {
                await page.context().setOffline(false);
            }
            // The online event must reload the list without a manual retry.
            await expect(decision).toBeVisible({ timeout: 15000 });
        }
        await decision.click();
        await expect(page).toHaveURL(run, { timeout: 30000 });
        await expect(button("Save report to Matter")).toBeVisible({ timeout: 30000 });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const inspect = main.getByText("Inspect clauses and playbook rule", { exact: true });
    await inspect.focus();
    await inspect.press("Enter");
    await expect(main.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
    await expect(main.getByText("Executed amendment: replace the original notice clause with 47 days.", { exact: true })).toBeVisible();
    await expect(main.getByText("The notice period must not exceed 45 days.", { exact: true })).toBeVisible();
    await inspect.press("Enter");
    await expect(inspect).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 950 });
    await primary.getByRole("button", { name: "Agents", exact: true }).click();
    if (inboxEnabled) {
        const decision = inbox.getByRole("link", { name: /Review decision/ });
        await expect(decision).toHaveAttribute("href", new URL(run).pathname + new URL(run).search);
        await inbox.getByLabel("Filter Agent Inbox").selectOption({ label: "Pending approvals" });
        await expect(decision).toHaveCount(1);
        await inbox.getByRole("button", { name: "View finding" }).click();
        await expect(inbox.getByText("The amendment increases the notice period by 17 days.")).toBeVisible();
        const sidebar = inbox.getByRole("navigation", { name: "Review tasks" });
        const tasks = sidebar.locator("summary").first();
        await expect(sidebar.locator('[aria-current="true"]')).toHaveCount(1);
        await tasks.press("Enter");
        await expect(sidebar.locator('[aria-current="true"]')).toBeHidden();
        await tasks.press("Enter");
        await expect(sidebar.locator('[aria-current="true"]')).toBeVisible();
        const passages = inbox.getByRole("button", { name: "Inspect passages" });
        const panel = page.getByRole("dialog", { name: "Review evidence" });
        for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            await expect(decision).toBeVisible();
            expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await page.screenshot({ path: test.info().outputPath("agent-inbox-" + width + ".png"), animations: "disabled" });
            await passages.press("Enter");
            await expect(panel.getByText("2 days over the playbook limit")).toBeVisible();
            await expect(panel.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
            await expect(panel.getByText("Executed amendment: replace the original notice clause with 47 days.", { exact: true })).toBeVisible();
            await expect(panel.getByText("The notice period must not exceed 45 days.", { exact: true })).toBeVisible();
            if (width === 1440) {
                await panel.getByRole("slider").press("ArrowRight");
                await expect(panel).toHaveCSS("width", "540px");
            } else {
                await expect(panel).toHaveCSS("width", width + "px");
            }
            expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await page.screenshot({ path: test.info().outputPath("agent-evidence-" + width + ".png"), animations: "disabled" });
            await page.keyboard.press("Escape");
            await expect(passages).toBeFocused();
        }
        await inbox.getByRole("button", { name: "Back to Agent Inbox" }).click();
        await expect(inbox.getByRole("button", { name: "View finding" })).toBeFocused();
        await expect(inbox.getByLabel("Filter Agent Inbox")).toHaveValue("Pending approvals");
        await expect(decision).toHaveAttribute("href", new URL(run).pathname + new URL(run).search);
        await decision.focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(run);
        await expect(button("Stop run")).toBeVisible();
        await page.goBack();
        await expect(inbox).toBeVisible();
        const shot = (name: string) => page.screenshot({ path: test.info().outputPath("agent-sidebar-" + name + ".png"), animations: "disabled" });
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await expect(nav).toBeHidden();
            expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await page.getByRole("button", { name: "Open sidebar" }).click();
            await expect(nav.getByRole("link", { name: "Resources" })).toBeInViewport();
            await shot(String(width));
            await nav.getByRole("link", { name: "Agent Inbox" }).click();
            await expect(nav).toBeHidden();
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(nav).toBeVisible();
        await shot("1440");
        await page.evaluate(() => document.documentElement.classList.add("dark"));
        await shot("1440-dark");
        await page.evaluate(() => document.documentElement.classList.remove("dark"));
        await page.getByRole("button", { name: "Close sidebar" }).click();
        await expect(nav.getByRole("link", { name: "Tasks & Runs" })).toBeInViewport();
        await shot("rail");
        await page.getByRole("button", { name: "Open sidebar" }).click();
        await expect(nav.getByText("Agent Inbox")).toBeVisible();
        await button("New task").click();
    }
    await expect(main.getByRole("link", { name: /Contract Review.*Awaiting your review/ }).first()).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("agents-overview.png"), animations: "disabled" });
    await nav.getByRole("link", { name: inboxEnabled ? "Tasks & Runs" : "Runs", exact: true }).click();
    await button("Needs review").click();
    const activitySearch = main.getByRole("searchbox", { name: "Search by Matter, agent or status" });
    await activitySearch.fill("Contract Review");
    const reviewLink = main.getByRole("link", { name: /Review decision/ });
    await expect(reviewLink).toHaveAttribute("href", new URL(run).pathname + new URL(run).search);
    await nav.getByRole("link", { name: "Approvals", exact: true }).click();
    await expect(activitySearch).toHaveValue("");
    await expect(reviewLink.getByText(/Review by/)).toBeVisible();
    await reviewLink.click();
    await expect(page).toHaveURL(run, { timeout: 30000 });
    await button("Stop run").click();
    await expect(main.getByText(/Stopped · Attempt/)).toBeVisible();
    await expect(button("Stop run")).toHaveCount(0);
    await matterNav.getByRole("link", { name: "Approvals" }).click();
    await expect(main.getByText("No pending decisions.")).toBeVisible();
    for (const destination of ["Assistant", "Workflows"] as const) {
        await openActivity(destination);
        await expect(dialog.getByText("No decisions waiting for you.")).toBeVisible();
        await dialog.getByRole("button", { name: "Runs", exact: true }).click();
        const stopped = dialog.getByRole("link", { name: /Stopped.*Open run/ });
        await expect(stopped).toHaveCount(2);
        await expect(stopped.first()).toHaveAttribute("href", new URL(run).pathname + new URL(run).search);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(button("Agent activity")).toBeFocused();
    }
    await primary.getByRole("button", { name: "Agents", exact: true }).click();
    await nav.getByRole("link", { name: "Approvals", exact: true }).click();
    await expect(main.getByText("No decisions waiting for you.")).toBeVisible();
    await nav.getByRole("link", { name: "My Agents", exact: true }).click();
    await expect(main.getByText("Version 1 · Supplier notice")).toBeVisible({ timeout: 30000 });
    await main.getByRole("searchbox").fill("Supplier notice");
    const latest = main.getByRole("link", { name: /Latest Contract Review.*Stopped/ });
    await expect(latest).toHaveAttribute("href", new URL(run).pathname + new URL(run).search);
    await latest.click();
    await expect(page).toHaveURL(run, { timeout: 30000 });
    await expect(main.getByText(/Stopped · Attempt/)).toBeVisible();
    await hub.click();
    if (catalogEnabled) {
        await catalogNav.getByRole("link", { name: "Installed" }).click();
        await expect(listingTitle("Installed")).toBeVisible();
        await expect(main.getByText(/Setup version 1/)).toBeVisible();
        await expect(main.getByText(/Supplier notice/)).toHaveCount(0);
        for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            await button("Remove").click();
            await expect(button("Cancel")).toBeFocused();
            expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await page.screenshot({ path: test.info().outputPath("agent-lexhub-installed-" + width + ".png"), animations: "disabled" });
            await button("Cancel").click();
            await expect(button("Remove")).toBeFocused();
        }
        await button("Remove").click();
        await button("Confirm removal").click();
        await expect(main.getByText("You haven’t added any agents.")).toBeVisible();
        // Adding it again restores the setup. The Matter's own copy and runs never depended on it.
        await link("Browse agents").click();
        await button("Add to My Agents · Contract Review").click();
        await expect(main.getByText("Setup version 1")).toBeVisible();
        await button("Remove").click();
        await button("Confirm removal").click();
        await expect(main.getByText("Not added")).toBeVisible();
        await expect(listingTitle("Contract Review")).toBeFocused();
        await page.goto(run, { waitUntil: "domcontentloaded" });
        await expect(main.getByText(/Stopped · Attempt/)).toBeVisible({ timeout: 60000 });
        return;
    }
    await link("Installed").click();
    // Discover also has a Remove button. Wait for the destination before opening its confirmation.
    await expect(main.getByRole("heading", { name: "Installed in this workspace" })).toBeVisible();
    await button("Remove").click();
    await button("Confirm removal").click();
    await expect(main.getByText(/No installed agents yet/)).toBeVisible();
});
