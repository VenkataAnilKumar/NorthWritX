import type { NoticeTeam, NoticeReviewResult } from "@northwrit/contracts";
import { buildNoticeReport, critiqueNoticeDraft } from "../workProducts.noticeReview";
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

it.each([["P0002", "not_found"], ["42501", "not_found"], ["55P03", "conflict"], ["NW403", "forbidden"]])(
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

const team: NoticeTeam = { drafting: "findings-drafting@1", critic: "completeness-critic@1", max_passes: 2 };
const uuid = (n: number) => "10000000-0000-4000-8000-00000000000" + n;
const clause = (n: number, days: number) => ({
    days, excerpt: `The notice period is ${days} days.`, text_revision: "1",
    source: { document_id: uuid(n), version_id: uuid(n + 2), filename: n + ".txt", version_number: 1,
        content_sha256: "a".repeat(64), locator: n === 1 ? "" : "Section 4" },
});
const finding: NoticeReviewResult = {
    original: clause(1, 30), amendment: clause(2, 47), preview_sha256: "a".repeat(64),
    rule: { playbook_id: uuid(5), playbook_name: "Policy", id: "notice", name: "Notice", ceiling_days: 45,
        criteria: "The notice period must not exceed 45 days.", snapshot_sha256: "b".repeat(64) },
    excess_days: 2, proposed_wording: "The notice period is 45 days.", missing_schedule: null, audit_excerpt: null,
};

it("checks the entire report against its assigned drafting role and both pinned citations", () => {
    const draft = buildNoticeReport(uuid(6), uuid(7), uuid(8), finding, team.drafting);
    expect(draft.assumptions).not.toContain("Proposed wording");
    expect(critiqueNoticeDraft(team, finding, draft)).toBe("passed");
    expect(critiqueNoticeDraft(team, finding, { ...draft, body: draft.body + " Approved." })).toBe("unsupported_claim");
    expect(critiqueNoticeDraft(team, finding, buildNoticeReport(uuid(6), uuid(7), uuid(8), finding))).toBe("unsupported_claim");
    for (const changed of [{ version_id: uuid(9) }, { locator: "Section 5" }, { content_sha256: "c".repeat(64) }]) {
        const sources = [draft.sources[0], { ...draft.sources[1], ...changed }];
        expect(critiqueNoticeDraft(team, finding, { ...draft, sources })).toBe("unsupported_claim");
    }
});

it("distinguishes a reported missing schedule from a contradiction", () => {
    const incomplete = { ...finding, missing_schedule: "Schedule A" };
    const draft = buildNoticeReport(uuid(6), uuid(7), uuid(8), incomplete, team.drafting);
    expect(critiqueNoticeDraft(team, incomplete, draft)).toBe("missing_schedule");
    expect(critiqueNoticeDraft({ ...team, critic: "terms-critic@1" }, incomplete, draft)).toBe("passed");
    expect(critiqueNoticeDraft(team, { ...incomplete, excess_days: 12 }, draft)).toBe("unsupported_claim");
});

it("returns only the rejection code and run ID to storage when the check fails", async () => {
    rpc.mockResolvedValueOnce({ data: {
        id: uuid(8), product_id: uuid(6), version_id: uuid(7), goal: "check_notice_ceiling",
        handoff: { coordinator: "master@1", evidence: "evidence-review@1", review: "contract-review@1",
            skill: "notice-report@1", ...team }, finding: { ...finding, excess_days: 12 },
    } }).mockResolvedValueOnce({ data: null });
    await handleNoticeRun(db, job);
    expect(rpc.mock.calls[1][1].p_report).toEqual({ request_id: uuid(8), verdict: "unsupported_claim" });
});

it("requires the signed day change exactly when the comparison skill is assigned", () => {
    const shorter = { ...finding, original: clause(1, 60) };
    const assigned: NoticeTeam = { ...team, comparison: "notice-change@1" };
    const report = buildNoticeReport(uuid(6), uuid(7), uuid(8), shorter, team.drafting, assigned.comparison);
    expect(report.body).toContain("Change from original (days) · -13");
    expect(critiqueNoticeDraft(assigned, shorter, report)).toBe("passed");
    expect(critiqueNoticeDraft(team, shorter, report)).toBe("unsupported_claim");
    expect(critiqueNoticeDraft(assigned, shorter, { ...report, body: report.body.replace("-13", "13") })).toBe("unsupported_claim");
});
