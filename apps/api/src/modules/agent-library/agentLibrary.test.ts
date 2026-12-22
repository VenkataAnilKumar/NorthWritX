import { beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../lib/supabase";
import { agentLibrary } from "./agentLibrary.service";

const pilot = vi.hoisted(() => vi.fn());
vi.mock("../research/research.service", () => ({ memoPilot: pilot }));
const rpc = vi.fn();
const db = { rpc } as unknown as Db;
beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    rpc.mockResolvedValue({ data: { installed: [] } });
});

it("scopes reads to the actor and only admits the designated memo reviewer", async () => {
    vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", "matter");
    await agentLibrary(db, "user", "personal");
    expect(rpc).toHaveBeenCalledWith("agent_library", {
        p_actor: "user", p_org: null, p_memo: null, p_data: { action: "list" },
    });
    pilot.mockReturnValue(true);
    await agentLibrary(db, "reviewer", "firm");
    expect(pilot).toHaveBeenLastCalledWith("matter", "firm", "reviewer");
    expect(rpc).toHaveBeenLastCalledWith("agent_library", expect.objectContaining({ p_org: "firm", p_memo: "matter" }));
});

it("rejects unsupported versions, grants, instructions and client scope", async () => {
    const save = { action: "save", name: "Check", minimum_days: 3, revision: 0 };
    for (const input of [undefined, { action: "list" }, { action: "install", resource: "other" },
        { ...save, actor: "bob" }, { ...save, tools: ["mail"] }, { ...save, minimum_days: -1 },
        { ...save, minimum_days: 0.5 }, { ...save, name: "   " }, { action: "copy", source_run: "bad" }]) {
        expect(await agentLibrary(db, "user", "firm", { input })).toMatchObject({ kind: "validation" });
    }
    expect(rpc).not.toHaveBeenCalled();
});

it("hides private resources and reports stale updates", async () => {
    for (const [code, kind] of [["P0002", "not_found"], ["23505", "conflict"], ["P0001", "conflict"]]) {
        rpc.mockResolvedValueOnce({ error: { code } });
        expect(await agentLibrary(db, "user", "firm")).toMatchObject({ kind });
    }
});
