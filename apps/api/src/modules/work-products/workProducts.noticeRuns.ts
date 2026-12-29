import { z } from "zod";
import { checkProjectAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { AGENT_WITHDRAWN, VERSION_UNAVAILABLE, agentWithdrawn, versionUnavailable } from "../agent-library/agentLibrary.service";
import { memoPilot } from "../research/research.service";
import type { NoticeAgentDecision, NoticeAgentSource, NoticeAgentResult, MatterAgentPage, MatterAgentRun, NoticeHandoff, NoticeTeam, NoticeIntake, NoticeRun, NoticeRunDecision, NoticeRunSummary } from "@northwrit/contracts";
import { dbJobsEnabled } from "../../lib/dbq/runner";
import type { Db, DbJobHandler } from "../../lib/dbq/types";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { draftInput } from "./workProducts.drafts";
import { buildNoticeReport, critiqueNoticeDraft, evaluateNotice, noticeInput, supportedNoticeFinding } from "./workProducts.noticeReview";

type Context = { projectId: string; userId: string; userEmail?: string; productId: string; versionId: string };
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const uuid = z.string().uuid();
const teamSchema = z.object({
    drafting: z.enum(["work-product-drafting@1", "findings-drafting@1"]),
    critic: z.enum(["terms-critic@1", "completeness-critic@1"]),
    max_passes: z.number().int().min(1).max(5),
}).strict() satisfies z.ZodType<NoticeTeam>;
const intakeSchema = z.object({
    team: teamSchema.optional(),
    goal: z.literal("check_notice_ceiling"), output: z.literal("private_report"),
    project_id: uuid, product_id: uuid, version_id: uuid, original_version_id: uuid, amendment_version_id: uuid, rule_sha256: digest,
}).strict() satisfies z.ZodType<NoticeIntake>;

// Only these local implementations may consume a guided handoff. Unknown versions fail closed.
const legacyHandoff = z.object({
    coordinator: z.literal("master@1"), evidence: z.literal("evidence-review@1"),
    review: z.literal("contract-review@1"), drafting: z.literal("work-product-drafting@1"),
    skill: z.literal("notice-report@1"),
}).strict();
const handoffSchema = z.union([legacyHandoff, legacyHandoff.extend({ ...teamSchema.shape, comparison: z.literal("notice-change@1").optional() })]) satisfies z.ZodType<NoticeHandoff>;

const start = z.object({
    intake: intakeSchema.optional(),
    request_id: z.string().uuid(), preview_sha256: digest, scope: noticeInput.omit({ save: true }).strict(),
}).strict();
const revision = z.number().int().min(1).max(5);
const decision = z.union([
    z.object({ action: z.enum(["cancel", "retry"]), revision }).strict(),
    z.object({ action: z.literal("save"), revision, checkpoint: digest }).strict(),
]);

async function operation<T extends NoticeRun | NoticeRunSummary[]>(
    db: Db, ctx: Context, action: "list" | "start" | "delegate" | "read" | NoticeRunDecision["action"],
    id: string | null, input: object = {},
): Promise<ServiceResult<T>> {
    if ((action === "start" || action === "delegate" || action === "retry") && !dbJobsEnabled())
        return failure("unavailable", "Report preparation is paused. Try again later.");
    const { data, error } = await db.rpc("contract_notice_run", {
        p_project: ctx.projectId, p_actor: ctx.userId, p_product: ctx.productId, p_version: ctx.versionId,
        p_run: id, p_action: action, p_data: input,
    });
    if (error?.code === AGENT_WITHDRAWN) return agentWithdrawn();
    if (error?.code === VERSION_UNAVAILABLE) return versionUnavailable();
    if (error?.code === "P0002" || error?.code === "42501") return failure("not_found", "Review run unavailable.");
    if (error?.code === "P0001" || error?.code === "55P03")
        return failure("conflict", "The review, evidence or decision changed. Reload before continuing.");
    if (error) return internalFailure(error);
    return ok(data as T);
}

export async function startNoticeRun(db: Db, ctx: Context, body: unknown): Promise<ServiceResult<NoticeRun>> {
    const parsed = start.safeParse(body);
    if (!parsed.success) return failure("validation", "Confirm the notice review inputs and current preview.");
    const { request_id, preview_sha256, scope, intake } = parsed.data;
    if (intake && (intake.project_id !== ctx.projectId || intake.product_id !== ctx.productId || intake.version_id !== ctx.versionId))
        return failure("conflict", "The selected Matter or draft changed. Confirm the review again.");
    const result = await evaluateNotice(db, ctx, ctx.productId, ctx.versionId, scope);
    if (!result.ok) return result;
    const { finding, snapshot } = result.data;
    if (preview_sha256 !== finding.preview_sha256)
        return failure("conflict", "The finding or its evidence changed. Preview it again.");
    if (intake && (intake.original_version_id !== finding.original.source.version_id ||
        intake.amendment_version_id !== finding.amendment.source.version_id ||
        intake.rule_sha256 !== finding.rule.snapshot_sha256))
        return failure("conflict", "The selected clauses or playbook changed. Confirm the review again.");
    return operation<NoticeRun>(db, ctx, intake ? "delegate" : "start", null, {
        request_id, finding, snapshot, ...(intake && { goal: intake.goal, team: intake.team }),
    });
}

export function listNoticeRuns(db: Db, ctx: Context) {
    return operation<NoticeRunSummary[]>(db, ctx, "list", null);
}

export function readNoticeRun(db: Db, ctx: Context, id: string) {
    return operation<NoticeRun>(db, ctx, "read", id);
}

export async function decideNoticeRun(db: Db, ctx: Context, id: string, body: unknown): Promise<ServiceResult<NoticeRun>> {
    const parsed = decision.safeParse(body);
    if (!parsed.success) return failure("validation", "Submit a valid decision for this report.");
    return operation<NoticeRun>(db, ctx, parsed.data.action, id, parsed.data);
}

export const handleNoticeRun: DbJobHandler = async (db, job) => {
    if (!job.claimed_at) throw new Error("Missing contract review lease");
    const claim = { p_job: job.id, p_attempt: job.attempts, p_claimed_at: job.claimed_at };
    const { data, error } = await db.rpc("prepare_notice_run", { ...claim, p_report: null });
    if (error) throw new Error("Unable to load contract review");
    if (!data) return;
    if ((data.goal != null || data.handoff != null) &&
        (data.goal !== "check_notice_ceiling" || !handoffSchema.safeParse(data.handoff).success))
        throw new Error("Unsupported contract review handoff");
    const handoff = data.handoff as NoticeHandoff | null;
    if (handoff && !handoff.critic && !supportedNoticeFinding(data.finding))
        throw new Error("Contract review finding conflicts with the selected evidence");
    const draft = draftInput.safeParse(buildNoticeReport(data.product_id, data.version_id, data.id, data.finding, handoff?.drafting, handoff?.comparison));
    if (!draft.success) throw new Error("Invalid notice report");
    const verdict = handoff?.critic && critiqueNoticeDraft(handoff, data.finding, draft.data);
    const report = !verdict ? draft.data : verdict === "passed"
        ? { verdict, critic: handoff.critic, draft: draft.data }
        : { verdict, request_id: data.id };
    const published = await db.rpc("prepare_notice_run", { ...claim, p_report: report });
    if (published.error) throw new Error("Unable to checkpoint contract review");
};

const inboxQuery = z.object({
    view: z.enum(["runs", "approvals"]).default("runs"),
    before: uuid.optional(),
}).strict();

export async function listMatterAgentRuns(db: Db, actor: Pick<Context, "projectId" | "userId" | "userEmail">,
    query: unknown): Promise<ServiceResult<MatterAgentPage>> {
    const parsed = inboxQuery.safeParse(query);
    if (!parsed.success) return failure("validation", "Choose a valid run list and cursor.");
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    if (!access.ok || !can(access.projectRole, "content.edit")) return failure("not_found", "Run history unavailable.");
    const org = access.project.org_id ?? null;
    const { data, error } = await db.rpc("matter_agent_runs", {
        p_project: actor.projectId, p_actor: actor.userId,
        p_memo_org: memoPilot(actor.projectId, org, actor.userId) ? org : null,
        p_pending: parsed.data.view === "approvals", p_before: parsed.data.before ?? null,
    });
    if (error?.code === "P0002" || error?.code === "42501") return failure("not_found", "Run history unavailable.");
    if (error) return internalFailure(error);
    const rows = data as MatterAgentRun[];
    return ok({ items: rows.slice(0, 25), next: rows.length > 25 ? rows[24].id : null });
}

const versionedSetup = { source_run: uuid, revision: z.number().int().min(1).max(2147483646) };
const setupAction = z.discriminatedUnion("action", [
    z.object({ ...versionedSetup, revision: versionedSetup.revision.or(z.literal(0)), action: z.literal("save"),
        task: z.string().trim().min(3).max(140).regex(/^[^\u0000-\u001f]+$/), minimum_days: z.number().int().min(0).max(999) }).strict(),
    z.object({ ...versionedSetup, action: z.enum(["test", "enable", "disable"]) }).strict(),
    z.object({ ...versionedSetup, action: z.literal("run"), request_id: uuid }).strict(),
]) satisfies z.ZodType<NoticeAgentDecision>;

export async function privateNoticeAgents(db: Db, actor: Pick<Context, "projectId" | "userId">, change?: { input: unknown }) {
    const parsed = change && setupAction.safeParse(change.input);
    if (parsed && !parsed.success) return failure("validation", "Check the private agent, revision and notice threshold.");
    if (parsed?.data.action === "run" && !dbJobsEnabled()) return failure("unavailable", "Report preparation is paused.");
    const { data, error } = await db.rpc("private_notice_agents", {
        p_project: actor.projectId, p_actor: actor.userId, p_data: parsed?.data ?? { action: "list" },
    });
    if (error?.code === AGENT_WITHDRAWN) return agentWithdrawn();
    if (error?.code === VERSION_UNAVAILABLE) return versionUnavailable();
    if (error?.code === "P0002" || error?.code === "42501") return failure("not_found", "Private agent unavailable.");
    if (["P0001", "55P03", "23505"].includes(error?.code ?? ""))
        return failure("conflict", "Check the saved setup, original evidence and test result before continuing.");
    if (error) return internalFailure(error);
    return ok(data as NoticeAgentResult | NoticeAgentSource[]);
}
