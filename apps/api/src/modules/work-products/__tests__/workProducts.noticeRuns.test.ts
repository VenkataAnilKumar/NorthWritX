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

it.each([
    { goal: "check_notice_ceiling", handoff: null },
    { goal: "check_notice_ceiling", handoff: { drafting: "external@1" } },
    { goal: "submit", handoff: { skill: "notice-report@1" } },
])("rejects an unsupported specialist assignment without producing a report", async data => {
    rpc.mockResolvedValueOnce({ data });
    await expect(handleNoticeRun(db, job)).rejects.toThrow("Unsupported contract review handoff");
    expect(rpc).toHaveBeenCalledTimes(1);
});

it("rejects a substituted Matter before loading the selected evidence", async () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const digest = "b".repeat(64);
    const response = await startNoticeRun(db, context, {
        request_id: id, preview_sha256: digest,
        scope: { playbook_id: id, rule_id: "notice", original: { source_index: 0, excerpt: "original" },
            amendment: { source_index: 1, excerpt: "amendment" } },
        intake: { goal: "check_notice_ceiling", output: "private_report", project_id: id,
            product_id: id, version_id: id, original_version_id: id, amendment_version_id: id, rule_sha256: digest },
    });
    expect(response).toMatchObject({ kind: "conflict" });
    expect(rpc).not.toHaveBeenCalled();
});

it.each([
    { excess_days: 12 },
    { proposed_wording: "The notice period is 60 days." },
    { amendment: { days: 47, excerpt: "The notice period is 49 days." } },
    { rule: { ceiling_days: 45, criteria: "The notice period must not exceed 40 days." } },
])("withholds a guided report when a claim conflicts with the evidence", async change => {
    rpc.mockResolvedValueOnce({ data: {
        goal: "check_notice_ceiling",
        handoff: { coordinator: "master@1", evidence: "evidence-review@1", review: "contract-review@1",
            drafting: "work-product-drafting@1", skill: "notice-report@1" },
        finding: {
            original: { days: 30, excerpt: "The notice period is 30 days." },
            amendment: { days: 47, excerpt: "The notice period is 47 days." },
            rule: { ceiling_days: 45, criteria: "The notice period must not exceed 45 days." },
            excess_days: 2, proposed_wording: "The notice period is 45 days.", ...change,
        },
    } });
    await expect(handleNoticeRun(db, job)).rejects.toThrow("finding conflicts with the selected evidence");
    expect(rpc).toHaveBeenCalledTimes(1);
});
