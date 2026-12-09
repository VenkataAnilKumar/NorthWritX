import fs from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("Matter Chat submits a Shield lookup and reloads its citation", async ({ page }) => {
    test.setTimeout(150_000);
    page.setDefaultTimeout(20_000);
    const fixture = JSON.parse(await fs.readFile(process.env.NORTHWRIT_ACCEPTANCE_MANIFEST!, "utf8")) as {
        matterId: string;
        chatId: string;
        owner: { email: string; password: string };
        documents: Array<{ document_id: string; filename: string }>;
        prompt: string;
        quote: string;
    };

    await page.goto("/login");
    await page.locator("#email").fill(fixture.owner.email);
    await page.locator("#password").fill(fixture.owner.password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
    await page.goto(`/projects/${fixture.matterId}/assistant/chat/${fixture.chatId}`);
    for (const { filename } of fixture.documents) {
        await page.getByText(filename, { exact: true }).first().click({ button: "right" });
        await page.getByRole("menuitem", { name: "Add to chat" }).click();
    }
    await page.locator("textarea[role=combobox]").fill(fixture.prompt);

    const turn = page.waitForRequest(req => req.method() === "POST" &&
        new URL(req.url()).pathname.endsWith(`/projects/${fixture.matterId}/chat`));
    await page.getByRole("button", { name: "Send message" }).click();
    const request = (await turn).postDataJSON();
    expect(request.model).toBe("ollama/qwen2.5:3b");
    expect(request.attached_documents.map((doc: { document_id: string }) => doc.document_id).sort())
        .toEqual(fixture.documents.map(doc => doc.document_id).sort());

    await expect(page.getByText(fixture.quote, { exact: false }).first()).toBeVisible({ timeout: 75_000 });
    await expect(page.getByRole("button", { name: /^Citation \d+$/ }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(fixture.quote, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: /^Citation \d+$/ }).first()).toBeVisible();
});
