import { beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../lib/supabase";
import { agentLibrary } from "./agentLibrary.service";

const pilot = vi.hoisted(() => vi.fn());
vi.mock("../research/research.service", () => ({ memoPilot: pilot }));
const audit = vi.hoisted(() => vi.fn());
vi.mock("../../lib/audit", () => ({ recordAudit: audit }));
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

it("accepts only known components in a firm's policy and records each real change once", async () => {
    const change = { action: "policy", policy_revision: 1, withdrawn: ["terms-critic@1"] };
    for (const input of [{ ...change, withdrawn: ["master@1"] }, { ...change, withdrawn: "terms-critic@1" },
        { ...change, policy_revision: -1 }, { ...change, org: "other" }, { ...change, withdrawn: undefined }])
        expect(await agentLibrary(db, "admin", "firm", { input })).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();

    rpc.mockResolvedValue({ data: { policy: { revision: 2, withdrawn: change.withdrawn } } });
    await agentLibrary(db, "admin", "firm", { input: change, email: "admin@example.test" });
    expect(audit).toHaveBeenCalledExactlyOnceWith(db, expect.objectContaining({ userId: "admin", orgId: "firm",
        userEmail: "admin@example.test", action: "org.agent_permissions.changed",
        detail: { org_id: "firm", revision: 2, withdrawn: ["terms-critic@1"] } }));
    // An unchanged save keeps its revision.
    await agentLibrary(db, "admin", "firm", { input: { ...change, policy_revision: 2 } });
    await agentLibrary(db, "admin", "firm");
    expect(audit).toHaveBeenCalledOnce();
});

it("checks version changes and records a refused one", async () => {
    const id = "10000000-0000-4000-8000-000000000002";
    const suspend = { action: "suspend", preset_id: id, reason: "Wrong ceiling" };
    for (const input of [{ ...suspend, reason: undefined }, { ...suspend, reason: "no" }, { ...suspend, reason: "x".repeat(201) },
        { ...suspend, actor: "other" }, { action: "clone", preset_id: id }, { action: "retire", preset_id: "v1" },
        { action: "evaluate", preset_ids: [] }, { action: "evaluate", preset_ids: [id, id, id] }])
        expect(await agentLibrary(db, "user", "firm", { input })).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
    for (const input of [suspend, { action: "resume", preset_id: id }, { action: "clone", preset_id: id, revision: 2 }])
        expect(await agentLibrary(db, "user", "firm", { input })).toMatchObject({ ok: true });
    rpc.mockResolvedValueOnce({ error: { code: "P0002" } });
    expect(await agentLibrary(db, "outsider", "firm", { input: suspend })).toMatchObject({ kind: "not_found" });
    expect(audit).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ error: { code: "NW423" } });
    expect(await agentLibrary(db, "user", "firm", { input: { action: "restore", revision: 2, preset_id: id } }))
        .toMatchObject({ kind: "conflict", code: "version_unavailable" });
    expect(audit).toHaveBeenCalledExactlyOnceWith(db, expect.objectContaining({ orgId: "firm", action: "agent.version.denied", status: "failed",
        detail: { requested: "restore", version_id: id, code: "NW423" } }));
});

it("requires a reason to send a shared setup back and records each firm decision", async () => {
    const id = "10000000-0000-4000-8000-000000000002";
    const reject = { action: "decide", release_id: id, decision: "reject", reason: "Limit is too high" };
    for (const input of [{ ...reject, reason: undefined }, { ...reject, decision: "approve" }, { ...reject, decision: "publish" },
        { action: "submit", preset_id: id, summary: "Too short" }, { action: "submit", preset_id: id, summary: "A clear purpose", audience: "public" },
        { action: "withdraw_release", release_id: id }, { action: "adopt", release_id: id }, { action: "cancel_release", release_id: "r1" }])
        expect(await agentLibrary(db, "admin", "firm", { input })).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
    const accepted = [[reject, { change: "reject", release_id: id }],
        [{ action: "decide", release_id: id, decision: "approve" }, { change: "approve", release_id: id }],
        [{ action: "submit", preset_id: id, summary: "Checks supplier notice periods" }, { change: "submit", version_id: id }],
        [{ action: "cancel_release", release_id: id }, { change: "cancel_release", release_id: id }],
        [{ action: "withdraw_release", release_id: id, reason: "Replaced" }, { change: "withdraw_release", release_id: id }]] as const;
    for (const [input, detail] of accepted) {
        expect(await agentLibrary(db, "admin", "firm", { input })).toMatchObject({ ok: true });
        expect(audit).toHaveBeenLastCalledWith(db, expect.objectContaining({ orgId: "firm", action: "org.agent_release.changed",
            detail: { org_id: "firm", ...detail } }));
    }
    // Using a shared setup changes only the reader's own versions.
    expect(await agentLibrary(db, "user", "firm", { input: { action: "adopt", revision: 1, release_id: id } })).toMatchObject({ ok: true });
    expect(audit).toHaveBeenCalledTimes(accepted.length);
});

it("tells the user when an administrator has withdrawn part of the review", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "NW403" } });
    expect(await agentLibrary(db, "user", "firm")).toMatchObject({ kind: "forbidden", code: "agent_withdrawn" });
});
