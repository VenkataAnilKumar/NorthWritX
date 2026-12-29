import { createHash } from "node:crypto";
import type { WorkProductVersion } from "@northwrit/contracts";
import { failure, internalFailure, ok } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { renderApprovedDocx, type DocxApproval } from "./workProducts.docx";

type Actor = { projectId: string; userId: string; userEmail?: string };
type Preparation = { matter_name: string; version: WorkProductVersion; approval: DocxApproval };

function approvedExportFailure(error: { code?: string }) {
    if (error.code === "P0002") return failure("not_found", "Matter or revision not found.");
    if (error.code === "P0001" || error.code === "55P03") {
        return failure("conflict", "Approval is unavailable or stale. Reload the current revision and verify its approval and evidence.", "approval_stale");
    }
    return internalFailure(error);
}

/** Renders the approved revision after checking access, approval and evidence. Nothing is recorded or released yet. */
export async function renderApprovedWorkProduct(db: Db, actor: Actor, productId: string, versionId: string, approvalId: string) {
    const prepared = await db.rpc("authorize_work_product_approved_export", {
        p_project_id: actor.projectId, p_product_id: productId, p_version_id: versionId,
        p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null, p_approval_id: approvalId,
        p_evidence_sha256: null, p_file_sha256: null,
    });
    if (prepared.error) return approvedExportFailure(prepared.error);
    const preparedExport = prepared.data as Preparation | null;
    if (preparedExport?.version.id !== versionId || preparedExport.approval.id !== approvalId)
        return internalFailure(new Error("Approved export preparation did not match the requested revision and approval."));
    const { version, matter_name, approval } = preparedExport;
    const bytes = await renderApprovedDocx({ id: actor.projectId, name: matter_name }, version, approval);
    const title = version.title.replace(/[\\/\x00-\x1f\x7f]/g, "_");
    return ok({ bytes, filename: `${title} - approved r${version.revision}.docx`, evidence: approval.evidence_sha256,
        digest: createHash("sha256").update(bytes).digest("hex") });
}

export async function exportApprovedWorkProduct(db: Db, actor: Actor, productId: string, versionId: string, approvalId: string) {
    const rendered = await renderApprovedWorkProduct(db, actor, productId, versionId, approvalId);
    if (!rendered.ok) return rendered;
    const { bytes, filename, evidence, digest } = rendered.data;
    const finalized = await db.rpc("authorize_work_product_approved_export", {
        p_project_id: actor.projectId, p_product_id: productId, p_version_id: versionId,
        p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null, p_approval_id: approvalId,
        p_evidence_sha256: evidence, p_file_sha256: digest,
    });
    if (finalized.error) return approvedExportFailure(finalized.error);
    if (!finalized.data?.export_id) return internalFailure(new Error("Approved export finalization did not return its record."));
    return ok({ bytes, filename });
}
