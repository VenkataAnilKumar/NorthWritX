import { beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/dbq/types";
import { listMatterAgentRuns } from "../workProducts.noticeRuns";

const mocks = vi.hoisted(() => ({ access: vi.fn(), pilot: vi.fn(), rpc: vi.fn() }));
vi.mock("../../../lib/access", () => ({ checkProjectAccess: mocks.access }));
vi.mock("../../research/research.service", () => ({ memoPilot: mocks.pilot }));
const db = { rpc: mocks.rpc } as unknown as Db;
const actor = { userId: "actor", projectId: "matter" };
beforeEach(() => {
    vi.resetAllMocks();
    mocks.access.mockResolvedValue({ ok: true, projectRole: "editor", project: { org_id: "org" } });
});

it("rejects a client-supplied scope, unsupported views, and viewer access", async () => {
    for (const query of [{ actor: "other" }, { org: "tenant" }, { view: "all" }, { before: "bad" }]) {
        expect(await listMatterAgentRuns(db, actor, query)).toMatchObject({ kind: "validation" });
    }
    mocks.access.mockResolvedValue({ ok: true, projectRole: "viewer", project: {} });
    expect(await listMatterAgentRuns(db, actor, {})).toMatchObject({ kind: "not_found" });
    expect(mocks.rpc).not.toHaveBeenCalled();
});

it("allows contract runs without disclosing the memo scope and pages by the last returned identity", async () => {
    mocks.rpc.mockResolvedValue({ data: Array.from({ length: 26 }, (_, id) => ({ id: String(id) })) });
    const result = await listMatterAgentRuns(db, actor, {});
    expect(result.ok && result.data.items).toHaveLength(25);
    expect(result).toMatchObject({ data: { next: "24" } });
    expect(mocks.rpc).toHaveBeenCalledWith("matter_agent_runs", {
        p_project: "matter", p_actor: "actor", p_pending: false, p_memo_org: null, p_before: null,
    });
});

it("uses the authorized organization for pending decisions and hides foreign cursors", async () => {
    const before = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    mocks.pilot.mockReturnValue(true);
    mocks.rpc.mockResolvedValue({ error: { code: "P0002" } });
    expect(await listMatterAgentRuns(db, actor, { view: "approvals", before })).toMatchObject({ kind: "not_found" });
    expect(mocks.pilot).toHaveBeenCalledWith("matter", "org", "actor");
    expect(mocks.rpc).toHaveBeenCalledWith("matter_agent_runs", expect.objectContaining({
        p_pending: true, p_memo_org: "org", p_before: before,
    }));
});
