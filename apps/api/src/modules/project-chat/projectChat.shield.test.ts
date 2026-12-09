import { afterEach, describe, expect, it, vi } from "vitest";
import { insertAuditEvent } from "../../lib/audit";
import type { Db } from "../../lib/supabase";
import { matterShieldProfile, shieldFetch } from "./projectChat.shield";

vi.mock("../../lib/audit", () => ({ insertAuditEvent: vi.fn() }));

const db = {} as Db;
const actor = { userId: "actor", action: "shield.decision" };
const destination = "http://127.0.0.1:11434/v1/chat/completions";

afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("Matter Chat Shield", () => {
    it("limits the profile to one organization and requires two distinct document IDs", () => {
        const id = "00000000-0000-0000-0000-000000000001";
        vi.stubEnv("NORTHWRIT_SHIELD_ORG_ID", id);
        vi.stubEnv("NORTHWRIT_SHIELD_MATTER_ID", id);
        vi.stubEnv("NORTHWRIT_SHIELD_DOCUMENT_VERSIONS", `${id}:${id},${id}:${id}`);

        expect(matterShieldProfile("another-org")).toBeNull();
        expect(() => matterShieldProfile(id)).toThrow("Invalid Shield Matter configuration");
        const second = "00000000-0000-0000-0000-000000000002";
        vi.stubEnv("NORTHWRIT_SHIELD_DOCUMENT_VERSIONS", `${id}:${id},${second}:${second}`);
        expect(matterShieldProfile(id)?.versions.get(second)).toBe(second);
    });

    it("records a blocked destination without sending a request", async () => {
        const send = vi.fn();
        vi.stubGlobal("fetch", send);
        await expect(shieldFetch(db, actor, "turn", vi.fn())("http://localhost:11434/v1/chat/completions")).rejects.toThrow("blocked");
        expect(send).not.toHaveBeenCalled();
        expect(insertAuditEvent).toHaveBeenCalledWith(db, expect.objectContaining({
            detail: expect.objectContaining({ decision: "deny", reason: "unapproved_destination" }),
        }));
    });

    it("blocks the outbound call when the decision cannot be saved", async () => {
        const send = vi.fn();
        vi.stubGlobal("fetch", send);
        vi.mocked(insertAuditEvent).mockRejectedValueOnce(new Error("Unavailable"));
        await expect(shieldFetch(db, actor, "turn", vi.fn())(destination)).rejects.toThrow("Unavailable");
        expect(send).not.toHaveBeenCalled();
    });

    it("links the decision and transport outcome and disallows redirects", async () => {
        const send = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
        vi.stubGlobal("fetch", send);
        await shieldFetch(db, actor, "turn", vi.fn())(destination, { body: "fixture text", method: "POST" });

        expect(send).toHaveBeenCalledWith(destination, expect.objectContaining({ redirect: "error" }));
        const [decision, outcome] = vi.mocked(insertAuditEvent).mock.calls.map(([, event]) => event);
        expect(decision.detail).toMatchObject({ requestId: "turn", decision: "allow" });
        expect(outcome.detail).toMatchObject({ attemptId: decision.detail?.attemptId, outcome: "response_received" });
        expect(JSON.stringify([decision, outcome])).not.toContain("fixture text");
    });
});
