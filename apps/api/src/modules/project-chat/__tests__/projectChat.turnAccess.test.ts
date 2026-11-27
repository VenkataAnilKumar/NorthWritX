import { afterEach, describe, expect, it, vi } from "vitest";
import { monitorProjectChatAccess } from "../projectChat.turnAccess";
import { checkProjectAccess, ensureChatAccess } from "../../../lib/access";

vi.mock("../../../lib/access", () => ({ checkProjectAccess: vi.fn(), ensureChatAccess: vi.fn() }));

const pollFixture = () => {
    const chat = { id: "chat", project_id: "matter", user_id: "editor", org_id: null };
    const select = { select: () => select, eq: () => select, maybeSingle: async () => ({ data: chat, error: null }) };
    return { db: { from: () => select } as never, projectId: "matter", chatId: "chat", userId: "editor", allowDocumentMutation: true };
};

describe("project chat turn access", () => {
    afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });

    it("aborts an active turn when the periodic check sees a revoked matter grant", async () => {
        vi.useFakeTimers();
        vi.mocked(checkProjectAccess).mockResolvedValueOnce({ ok: true, projectRole: "editor" } as never).mockResolvedValue({ ok: false });
        vi.mocked(ensureChatAccess).mockResolvedValue({ ok: true, projectRole: "editor" } as never);
        const guard = monitorProjectChatAccess(pollFixture());
        try {
            await guard.check();
            await vi.advanceTimersByTimeAsync(2000);
            expect(guard.signal.aborted).toBe(true);
            await expect(guard.check()).rejects.toMatchObject({ name: "AbortError" });
        } finally { guard.finish(); }
    });

    it.each(["matter downgrade", "chat permission removed"])("blocks a checkpoint after %s", async change => {
        vi.mocked(checkProjectAccess).mockResolvedValue({ ok: true, projectRole: change === "matter downgrade" ? "viewer" : "editor" } as never);
        vi.mocked(ensureChatAccess).mockResolvedValue({ ok: false });
        const guard = monitorProjectChatAccess(pollFixture());
        try { await expect(guard.check()).rejects.toMatchObject({ name: "AbortError" }); }
        finally { guard.finish(); }
    });
});
