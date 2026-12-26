import { createHash } from "node:crypto";
import { z } from "zod";
import type { ResearchFiling, ResearchFilingAction } from "@northwrit/contracts";
import { dbJobsEnabled } from "../../lib/dbq/runner";
import type { Db, DbJobHandler } from "../../lib/dbq/types";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isUuid } from "../../lib/uuid";
import { type Actor, isResearchFixtureEnabled, readCollection, resolveCollection } from "./research.collection";

export function testFilingEnabled(projectId: string) {
    return isResearchFixtureEnabled(projectId) && process.env.NORTHWRIT_TEST_FILING_MATTER_ID === projectId;
}

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const decision = z.union([
    z.object({ action: z.literal("prepare") }).strict(),
    z.object({ action: z.enum(["approve", "cancel", "reconcile"]), checkpoint: digest }).strict(),
]);

export async function researchFiling(
    db: Db, actor: Actor, run: string, body?: unknown,
): Promise<ServiceResult<ResearchFiling>> {
    const missing = failure("not_found", "Filing unavailable.");
    if (!isUuid(run) || !testFilingEnabled(actor.projectId)) return missing;
    const catalog = await readCollection(db, actor);
    if (!catalog) return missing;
    let request: ResearchFilingAction | undefined;
    if (body !== undefined) {
        const parsed = decision.safeParse(body);
        if (!parsed.success) return failure("validation", "Provide a valid filing decision.");
        request = parsed.data;
        if (request.action !== "cancel" && !dbJobsEnabled()) return failure("unavailable", "Filing checks are paused.");
    }
    const { data, error } = await db.rpc("research_filing", {
        p_run: run, p_actor: actor.userId, p_project: actor.projectId, p_catalog: catalog,
        p_action: request?.action ?? "read", p_checkpoint: request && "checkpoint" in request ? request.checkpoint : null,
    });
    if (error?.code === "P0002") return missing;
    if (error?.code === "P0001") return failure("conflict", "The filing or its approval changed. Reload the run.");
    if (error) return internalFailure(error);
    return ok(data as ResearchFiling);
}

const identity = z.object({ key: z.string().min(1), digest });
const acknowledgement = identity.extend({ receipt: z.string().refine(isUuid).nullable() }).strict();

export const handleResearchFiling: DbJobHandler = async (db, job) => {
    const projectId = job.payload.projectId;
    if (!job.claimed_at || typeof projectId !== "string" || !testFilingEnabled(projectId))
        throw new Error("Test filing unavailable");
    const claim = {
        p_job: job.id, p_attempt: job.attempts, p_claimed_at: job.claimed_at,
        p_project: projectId, p_catalog: resolveCollection(projectId),
    };
    async function step(phase: "inspect" | "intent" | "pause" | "record" | "complete", receipt?: string) {
        const { data, error } = await db.rpc("research_filing_step", { ...claim, p_phase: phase, p_receipt: receipt ?? null });
        if (error) throw new Error("Filing state could not be persisted");
        return data;
    }

    const initial = await step("inspect");
    if (initial === null) return;
    const { key, digest: hash, receipt } = acknowledgement.parse(initial);
    if (receipt) {
        await step("complete");
        return;
    }

    // The two destination procedures exist only on the isolated verification stack.
    // An unrecognized response or transport error is never proof of absence.
    async function destination(payload?: string) {
        try {
            const { data, error } = payload === undefined
                ? await db.rpc("test_filing_lookup", { p_key: key, p_digest: hash })
                : await db.rpc("test_filing_accept", { ...claim, p_key: key, p_digest: hash, p_payload: payload });
            const parsed = acknowledgement.safeParse(data);
            if (!error && parsed.success && parsed.data.key === key && parsed.data.digest === hash)
                return parsed.data.receipt;
        } catch {
            // Preserve uncertainty without copying the response or draft into job logs.
        }
        return undefined;
    }

    let accepted = await destination();
    if (accepted === null) {
        const intent = await step("intent");
        if (!intent) return;
        if (intent.key !== key || typeof intent.payload !== "string" ||
            createHash("sha256").update(intent.payload).digest("hex") !== hash) {
            await step("pause");
            return;
        }
        accepted = await destination(intent.payload);
    }
    if (!accepted) {
        await step("pause");
        return;
    }
    await step("record", accepted);
    await step("complete");
};
