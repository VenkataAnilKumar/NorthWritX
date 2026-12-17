import { z } from "zod";
import type { WorkProductReview, WorkProductReviewer } from "@northwrit/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

type Actor = { projectId: string; userId: string; userEmail?: string };
const reviewerInput = z.object({ email: z.string().trim().max(254).email() }).strict();
const transitionInput = z.object({
    action: z.enum(["submit", "request_changes", "approve"]),
    expected_event_id: z.string().uuid().nullable(),
    request_id: z.string().uuid(),
    reason: z.string().trim().min(1).max(2000).refine(value => !value.includes("\0")).optional(),
}).strict().refine(value => value.action === "request_changes" ? !!value.reason : !value.reason);

function reviewFailure(error: { code?: string }) {
    if (error.code === "P0002") return failure("not_found", "Matter or work product not found.");
    if (error.code === "42501") return failure("forbidden", "This review action requires an authorized Matter editor or designated reviewer.");
    if (error.code === "22023") return failure("validation", "Choose an existing Matter editor or owner with a confirmed account email.");
    if (error.code === "P0001" || error.code === "55P03" || error.code === "23505")
        return failure("conflict", "The review state, access or evidence changed. Reload this revision before trying again.");
    return internalFailure(error);
}

export async function manageWorkProductReviewer(db: Db, actor: Actor, change?: { payload: unknown } | null): Promise<ServiceResult<WorkProductReviewer | null>> {
    const parsed = change && reviewerInput.safeParse(change.payload);
    if (parsed && !parsed.success) return failure("validation", "Enter the confirmed email of an existing Matter editor or owner.");
    const { data, error } = await db.rpc("manage_work_product_reviewer", {
        p_project_id: actor.projectId, p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null,
        p_change: change === null ? { email: null } : parsed?.data ?? null,
    });
    return error ? reviewFailure(error) : ok(data as WorkProductReviewer | null);
}

export async function reviewWorkProductRevision(db: Db, actor: Actor, productId: string, versionId: string,
    change?: { payload: unknown },
): Promise<ServiceResult<WorkProductReview | null>> {
    const parsed = change && transitionInput.safeParse(change.payload);
    if (parsed && !parsed.success) return failure("validation", "Provide a valid review decision. A changes request requires a reason.");
    const { data, error } = await db.rpc("review_work_product_revision", {
        p_project_id: actor.projectId, p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null,
        p_product_id: productId, p_version_id: versionId, p_transition: parsed?.data ?? null,
    });
    return error ? reviewFailure(error) : ok(data as WorkProductReview | null);
}
