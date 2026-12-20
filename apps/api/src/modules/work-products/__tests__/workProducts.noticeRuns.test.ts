import { afterEach, expect, it, vi } from "vitest";
import type { Db, DbJob } from "../../../lib/dbq/types";
import { decideNoticeRun, handleNoticeRun, readNoticeRun, startNoticeRun } from "../workProducts.noticeRuns";

const context = { projectId: "matter", userId: "editor", productId: "draft", versionId: "version" };
const job = { id: "job", claimed_at: "2026-12-20T01:00:00Z", attempts: 2 } as DbJob;
const rpc = vi.fn();
const db = { rpc } as unknown as Db;
afterEach(() => { rpc.mockReset(); vi.unstubAllEnvs(); });

it("rejects client supplied findings, report overrides and non-current decision shapes", async () => {
    expect(await startNoticeRun(db, context, { finding: {}, snapshot: {} })).toMatchObject({ kind: "validation" });
    for (const input of [
        { action: "save", revision: 1 },
        { action: "save", checkpoint: "a".repeat(64), revision: 1, report: "override" },
        { action: "cancel", revision: 0 }, { action: "retry", revision: 6 }, { action: "approve", revision: 1 },
    ]) expect(await decideNoticeRun(db, context, "id", input)).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
});

it("allows a stop while retry dispatch is paused", async () => {
    vi.stubEnv("DB_JOBS_ENABLED", "false");
    expect(await decideNoticeRun(db, context, "id", { action: "retry", revision: 1 })).toMatchObject({ kind: "unavailable" });
    rpc.mockResolvedValueOnce({ data: { status: "cancelled" } });
    expect(await decideNoticeRun(db, context, "id", { action: "cancel", revision: 1 })).toMatchObject({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("contract_notice_run", {
        p_run: "id", p_actor: "editor", p_product: "draft", p_version: "version", p_project: "matter",
        p_action: "cancel", p_data: { action: "cancel", revision: 1 },
    });
});

it.each([["P0002", "not_found"], ["42501", "not_found"], ["55P03", "conflict"]])(
    "maps %s without disclosing database details", async (code, kind) => {
        rpc.mockResolvedValueOnce({ error: { code, message: "private evidence" } });
        const response = await readNoticeRun(db, context, "run");
        expect(response).toMatchObject({ kind });
        expect(JSON.stringify(response)).not.toContain("private evidence");
    },
);

it("never publishes for a missing or superseded lease", async () => {
    await expect(handleNoticeRun(db, { ...job, claimed_at: null })).rejects.toThrow("Missing contract review lease");
    rpc.mockResolvedValueOnce({ data: null });
    await handleNoticeRun(db, job);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("prepare_notice_run", {
        p_job: job.id, p_attempt: job.attempts, p_claimed_at: job.claimed_at, p_report: null,
    });
});
