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

it("validates the entire builder procedure and accepts only a reference for versioning", async () => {
    const team = { drafting: "findings-drafting@1", critic: "completeness-critic@1", max_passes: 1 };
    const sample = { original: 30, amended: 47, ceiling: 45, missing_schedule: false };
    const workflow = { team, instructions: "Read the schedule" };
    const input = { name: "Supplier", minimum_days: 3, sample, workflow };
    const action = { action: "test", revision: 0, draft_id: null, input };
    for (const bad of [{ tools: ["mail"] }, { result: { status: "passed" } }, { sample: { ...sample, original: 0 } },
        { workflow: { ...workflow, instructions: "x".repeat(501) } },
        { workflow: { ...workflow, team: { ...team, comparison: "external@1" } } },
        { workflow: { ...workflow, team: { ...team, max_passes: 6 } } }]) {
        expect(await agentLibrary(db, "user", "firm", { input: { ...action, input: { ...input, ...bad } } }))
            .toMatchObject({ kind: "validation" });
    }
    const save = { action: "save", revision: 0, draft_id: "10000000-0000-4000-8000-000000000001" };
    expect(await agentLibrary(db, "user", "firm", { input: { ...save, input } })).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
    for (const valid of [action, save]) {
        await agentLibrary(db, "user", "firm", { input: valid });
        expect(rpc).toHaveBeenLastCalledWith("agent_library", expect.objectContaining({ p_data: valid }));
    }
});

it("hides private resources and reports stale updates", async () => {
    for (const [code, kind] of [["P0002", "not_found"], ["23505", "conflict"], ["P0001", "conflict"]]) {
        rpc.mockResolvedValueOnce({ error: { code } });
        expect(await agentLibrary(db, "user", "firm")).toMatchObject({ kind });
    }
});

it("only forwards a well-formed private review checkpoint with a copy", async () => {
    const copy = { action: "copy", revision: 1, source_run: "10000000-0000-4000-8000-000000000001",
        preset_id: "10000000-0000-4000-8000-000000000002", private_checkpoint: "a".repeat(64) };
    for (const input of [{ ...copy, private_checkpoint: "" }, { ...copy, action: "save" }, { ...copy, approved: true }]) {
        expect(await agentLibrary(db, "user", "firm", { input })).toMatchObject({ kind: "validation" });
    }
    expect(rpc).not.toHaveBeenCalled();
    await agentLibrary(db, "user", "firm", { input: copy });
    expect(rpc).toHaveBeenCalledWith("agent_library", expect.objectContaining({ p_data: copy }));
});
