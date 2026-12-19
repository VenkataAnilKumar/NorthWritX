import { z } from "zod";
import type { ResearchRun, ResearchRunDecision, ResearchRunInput, ResearchRunSummary } from "@northwrit/contracts";
import { dbJobsEnabled } from "../../lib/dbq/runner";
import type { Db, DbJobHandler } from "../../lib/dbq/types";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isUuid } from "../../lib/uuid";
import { type Actor, readCollection, resolveCollection, validDate } from "./research.collection";
import { testFilingEnabled } from "./research.filing";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const finding = z.string().trim().min(1).max(20000);
const label = z.string().min(1).max(100);
const start = z.object({
    id: z.string().refine(isUuid),
    question: z.string().trim().min(1).max(1000),
    finding,
    as_of: z.string().refine(validDate),
    version_id: label,
    evidence: z.array(z.object({
        source_id: label, version_id: label, section_id: label, content_sha256: digest,
    }).strict()).min(1).max(5),
}).strict();

const revision = z.number().int().min(1).max(5);
const decision = z.discriminatedUnion("action", [
    z.object({ action: z.literal("approve"), revision, checkpoint: digest }).strict(),
    z.object({ action: z.literal("revise"), revision, checkpoint: digest, finding }).strict(),
    z.object({ action: z.literal("retry"), revision }).strict(),
    z.object({ action: z.literal("cancel"), revision }).strict(),
]);

async function runOperation<T extends ResearchRun | ResearchRunSummary[]>(
    db: Db, actor: Actor, action: "start" | "read" | "list" | ResearchRunDecision["action"],
    id: string | null, input: ResearchRunInput | ResearchRunDecision | null,
): Promise<ServiceResult<T>> {
    if (id !== null && !isUuid(id)) return failure("not_found", "Run not found.");
    const collection = await readCollection(db, actor);
    if (!collection) return failure("not_found", "Run not found.");
    if (["start", "retry", "revise"].includes(action) && !dbJobsEnabled())
        return failure("unavailable", "Source checks are paused. Try again later.");
    const { data, error } = await db.rpc("research_run", {
        p_project: actor.projectId, p_actor: actor.userId, p_action: action, p_id: id,
        p_data: input ?? {}, p_catalog: collection,
    });
    if (error?.code === "P0002") return failure("not_found", "Run not found.");
    if (error?.code === "P0001") return failure("conflict", "The request, sources or review changed. Reopen the run or start a new check.");
    if (error) return internalFailure(error);
    if (data?.status === "completed" && testFilingEnabled(actor.projectId)) data.test_filing_enabled = true;
    return ok(data as T);
}

export function listResearchRuns(db: Db, actor: Actor) {
    return runOperation<ResearchRunSummary[]>(db, actor, "list", null, null);
}

export function readResearchRun(db: Db, actor: Actor, id: string) {
    return runOperation<ResearchRun>(db, actor, "read", id, null);
}

export async function startResearchRun(db: Db, actor: Actor, body: unknown): Promise<ServiceResult<ResearchRun>> {
    const parsed = start.safeParse(body);
    if (!parsed.success) return failure("validation", "Provide the draft and exact source references.");
    return runOperation<ResearchRun>(db, actor, "start", null, parsed.data);
}

export async function decideResearchRun(db: Db, actor: Actor, id: string, body: unknown): Promise<ServiceResult<ResearchRun>> {
    const parsed = decision.safeParse(body);
    if (!parsed.success) return failure("validation", "Provide a valid decision for this revision.");
    return runOperation<ResearchRun>(db, actor, parsed.data.action, id, parsed.data);
}

export const handleResearchRun: DbJobHandler = async (db, job) => {
    const { projectId } = job.payload;
    if (!job.claimed_at || typeof projectId !== "string" || !isUuid(projectId))
        throw new Error("Invalid research job");
    const { error } = await db.rpc("check_research_run", {
        p_job: job.id, p_attempt: job.attempts, p_claimed_at: job.claimed_at,
        p_project: projectId, p_catalog: resolveCollection(projectId) ?? [],
    });
    if (error) throw new Error("Research check could not commit");
};
