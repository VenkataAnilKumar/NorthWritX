import { z } from "zod";
import type { WorkProductClaimReview } from "@northwrit/contracts";
import { claimContext } from "../../lib/claimContext";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { readWorkProductVersion } from "./workProducts.drafts";

type Actor = { projectId: string; userId: string; userEmail?: string };
const text = (max: number) => z.string().trim().min(1).max(max).refine(value => !value.includes("\0"));
const input = z.object({
    id: z.string().refine(isUuid),
    claim: text(2000),
    rationale: text(4000),
    state: z.enum(["verified", "unverified", "contradicted"]),
    evidence: z.object({ source_index: z.number().int().min(0).max(49), excerpt: text(4000) }).strict().nullable(),
    missing_source: text(200).optional(),
}).strict();

export async function reviewWorkProductClaims(
    db: Db, actor: Actor, productId: string, versionId: string, before: unknown, request?: { payload: unknown },
): Promise<ServiceResult<WorkProductClaimReview>> {
    if (before !== undefined && (typeof before !== "string" || !isUuid(before)))
        return failure("validation", "Invalid claim assessment cursor.");
    let assessment;
    if (request) {
        const parsed = input.safeParse(request.payload);
        if (!parsed.success || (!parsed.data.evidence && parsed.data.state !== "unverified"))
            return failure("validation", "Provide a claim, decision and rationale. Verified and Contradicted assessments require a passage.");
        if (parsed.data.missing_source && parsed.data.evidence)
            return failure("validation", "Record the missing source without a passage.");
        const read = await readWorkProductVersion(db, actor, productId, versionId);
        if (!read.ok) return read;
        const { evidence, ...fields } = parsed.data;
        const context = claimContext(read.data.version.body, fields.claim);
        if (!context) return failure("validation", "Copy an exact claim with enough surrounding words to identify it in the saved draft.");
        assessment = { ...fields, ...evidence, claim_context: context };
    }
    const { data, error } = await db.rpc("review_work_product_claims", {
        p_project_id: actor.projectId, p_product_id: productId, p_version_id: versionId,
        p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null, p_before: before ?? null,
        p_assessment: assessment ?? null,
    });
    if (error?.code === "P0002") return failure("not_found", "Draft revision or claim assessment not found.");
    if (error?.code === "42501") return failure("forbidden", "Recording a claim assessment requires Matter editor access.");
    if (error?.code === "P0001" || error?.code === "55P03")
        return failure("conflict", "The revision or access changed, or the exact passage could not be verified against the pinned source. Reopen the review and check the evidence.");
    return error ? internalFailure(error) : ok(data as WorkProductClaimReview);
}
