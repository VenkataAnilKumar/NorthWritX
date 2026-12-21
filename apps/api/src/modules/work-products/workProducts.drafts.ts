import { z } from "zod";
import type { WorkProduct, WorkProductDraftInput, WorkProductSourceRef, WorkProductVersion, WorkProductSaveResponse, WorkProductReadResponse, WorkProductVersionPage, WorkProductSourceReview } from "@northwrit/contracts";
import type { Db } from "../../lib/supabase";
import { checkProjectAccess } from "../../lib/access";
import { mapWithConcurrency } from "../../lib/concurrency";
import { can } from "../../lib/permissions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { resolveWorkProductSources } from "../documents/documents.service";
import { currentMemoOrigin } from "../research/research.service";
import { renderDraftDocx } from "./workProducts.docx";

type Actor = { projectId: string; userId: string; userEmail?: string };
const uuid = z.string().uuid();
const invalidXml = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u;
const validText = (value: string, max: number) => Array.from(value).length <= max && !invalidXml.test(value);
const boundedText = (max: number) => z.string().refine(value => validText(value, max));
export const draftInput = z.object({
    request_id: uuid, expected_version_id: uuid.nullable(),
    title: z.string().trim().min(1).refine(value => validText(value, 200)),
    body: boundedText(100000).refine(value => value.trim().length > 0),
    scope: boundedText(10000), assumptions: boundedText(10000),
    sources: z.array(z.object({ document_id: uuid, version_id: uuid,
        content_sha256: z.string().regex(/^[a-f0-9]{64}$/), locator: boundedText(200).optional(),
    }).strict()).max(50),
}).strict();

export async function listWorkProducts(db: Db, actor: Actor, limit: number, offset: number): Promise<ServiceResult<WorkProduct[]>> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(offset) || offset < 0 || offset > 10000)
        return failure("validation", "Use a limit of 1–50 and an offset of 0–10000.");
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    if (!access.ok) return failure("not_found", "Matter not found.");
    const { data, error } = await db.from("work_products").select("*").eq("project_id", actor.projectId)
        .order("updated_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
    return error ? internalFailure(error) : ok(data as WorkProduct[]);
}

export async function saveWorkProduct(db: Db, actor: Actor, workProductId: string | null, payload: unknown,
    notice?: { productId: string; versionId: string; snapshot: Record<string, unknown> },
): Promise<ServiceResult<WorkProductSaveResponse>> {
    const parsed = draftInput.safeParse(payload);
    if (!parsed.success || (workProductId === null && parsed.data.expected_version_id !== null) || (workProductId !== null && !parsed.data.expected_version_id))
        return failure("validation", "Provide a valid draft and the expected current version (null for a new work product).");
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    if (!access.ok) return failure("not_found", "Matter not found.");
    if (!can(access.projectRole, "content.edit")) return failure("forbidden", "Editing matter content requires editor access.");
    const args = {
        p_project_id: actor.projectId,
        p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null, p_payload: parsed.data as WorkProductDraftInput,
    };
    const { data, error } = notice
        ? await db.rpc("save_work_product_notice_report", {
            ...args, p_origin_product_id: notice.productId, p_origin_version_id: notice.versionId, p_snapshot: notice.snapshot,
        })
        : await db.rpc(workProductId ? "save_work_product_review_successor" : "save_work_product_version",
            { ...args, p_work_product_id: workProductId });
    if (error?.code === "P0002") return failure("not_found", "Matter or work product not found.");
    if (error?.code === "42501") return failure("forbidden", "Editing matter content requires editor access.");
    if (error?.code === "P0001" || error?.code === "55P03") return failure("conflict", "The draft, request identity or evidence changed. Reload and review before saving.");
    if (error) return internalFailure(error);
    const saved = data as WorkProductSaveResponse;
    if (!saved.work_product.research_memo_id) return ok(saved);
    const origin = await currentMemoOrigin(db, actor, saved.work_product.id, saved.version.body);
    // The revision has already committed. A failed follow-up check cannot undo it.
    return ok({ ...saved, evidence_status: origin.ok && origin.data ? "current" as const : "changed_or_unavailable" as const });
}

async function productAccess(db: Db, actor: Actor, id: string) {
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    if (!access.ok) return failure("not_found", "Matter not found.");
    const { data, error } = await db.from("work_products").select("*,projects(name)").eq("id", id).eq("project_id", actor.projectId).maybeSingle();
    if (error) return internalFailure(error);
    if (!data) return failure("not_found", "Work product not found.");
    const { projects, ...product } = data as WorkProduct & { projects?: { name: string } | null };
    return ok({ product, matterName: projects?.name ?? "Matter" });
}

export async function readWorkProductVersion(db: Db, actor: Actor, id: string, versionId: string | null,
    includeNoticeStatus = false,
): Promise<ServiceResult<WorkProductReadResponse>> {
    const access = await productAccess(db, actor, id);
    if (!access.ok) return access;
    const { data, error } = await db.from("work_product_versions").select("*")
        .eq("work_product_id", id).eq("id", versionId ?? access.data.product.current_version_id).maybeSingle();
    if (error) return internalFailure(error);
    if (!data) return failure("not_found", "Draft version not found.");
    const version = data as WorkProductVersion;
    const [sources, notice] = await Promise.all([
        resolveWorkProductSources(db, { ...actor, sources: version.sources }),
        includeNoticeStatus ? db.rpc("read_work_product_notice_evidence_status", {
            p_project_id: actor.projectId, p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null, p_version_id: version.id,
        }) : null,
    ]);
    if (notice?.error) return internalFailure(notice.error);
    const noticeStatus = notice?.data ? { notice_evidence_status: notice.data as WorkProductReadResponse["notice_evidence_status"] } : {};
    if (sources.ok) {
        const product = access.data.product;
        const origin = product.research_memo_id ? await currentMemoOrigin(db, actor, product.id, version.body) : ok(true);
        if (!origin.ok) return origin;
        return ok({ work_product: product, version, evidence_status: origin.data ? "current" : "changed_or_unavailable", ...noticeStatus });
    }
    if (sources.kind !== "conflict") return sources;

    // The batch resolver fails if any source is unavailable. Resolve each
    // remaining slot independently before sending metadata from saved drafts.
    const resolved = await mapWithConcurrency(version.sources, 4, source =>
        resolveWorkProductSources(db, { ...actor, sources: [source] }));
    const visibleSources: WorkProductVersion["sources"] = [];
    const sourceIndices: number[] = [];
    for (const [index, entry] of resolved.entries()) {
        if (!entry.ok) {
            if (entry.kind !== "conflict") return entry;
            continue;
        }
        const [source] = entry.data;
        if (source) {
            visibleSources.push(source);
            sourceIndices.push(index);
        }
    }
    return ok({ work_product: access.data.product, version: { ...version, sources: visibleSources },
        evidence_status: "changed_or_unavailable", source_indices: sourceIndices, ...noticeStatus });
}

export async function listWorkProductVersions(db: Db, actor: Actor, id: string, limit: number, offset: number): Promise<ServiceResult<WorkProductVersionPage>> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(offset) || offset < 0 || offset > 10000)
        return failure("validation", "Use a limit of 1–50 and an offset of 0–10000.");
    const access = await productAccess(db, actor, id);
    if (!access.ok) return access;
    const { data, error } = await db.from("work_product_versions").select("id,work_product_id,revision,title,created_by,author_label,created_at")
        .eq("work_product_id", id).order("revision", { ascending: false }).range(offset, offset + limit - 1);
    return error ? internalFailure(error) : ok({ current_version_id: access.data.product.current_version_id, versions: data });
}

const replacementInput = z.object({
    previous_index: z.number().int().min(0).max(49),
    replacement_index: z.number().int().min(0).max(49),
    rationale: z.string().trim().min(1).refine(value => validText(value, 1000)),
}).strict();

export async function reviewWorkProductSources(
    db: Db, actor: Actor, id: string, versionId: string, body?: { payload: unknown },
): Promise<ServiceResult<WorkProductSourceReview>> {
    const parsed = body && replacementInput.safeParse(body.payload);
    if (parsed && !parsed.success) return failure("validation", "Select both source versions and explain why the replacement applies.");
    const { data, error } = await db.rpc("review_work_product_sources", {
        p_project_id: actor.projectId, p_product_id: id, p_version_id: versionId,
        p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null, p_replacement: parsed?.data ?? null,
    });
    if (error?.code === "P0002") return failure("not_found", "Draft revision or predecessor not found.");
    if (error?.code === "42501") return failure("forbidden", "Recording a replacement requires Matter editor access.");
    if (error?.code === "P0001" || error?.code === "55P03")
        return failure("conflict", "The draft, access or source references changed. Reopen the source review.");
    return error ? internalFailure(error) : ok(data as WorkProductSourceReview);
}

export async function exportWorkProductVersion(db: Db, actor: Actor, id: string, versionId: string) {
    const draft = await readWorkProductVersion(db, actor, id, versionId);
    if (!draft.ok) return draft;
    if (draft.data.evidence_status !== "current") return failure("conflict", "Source references changed or are unavailable. Review the draft sources before export.");
    const access = await productAccess(db, actor, id);
    if (!access.ok) return access;
    // Sources were checked before rendering. The second check below is finalization.
    const bytes = await renderDraftDocx({ id: actor.projectId, name: access.data.matterName }, draft.data.version);
    const sources: WorkProductSourceRef[] = draft.data.version.sources;
    const final = await resolveWorkProductSources(db, { ...actor, sources });
    if (!final.ok) return final;
    if (access.data.product.research_memo_id) {
        const origin = await currentMemoOrigin(db, actor, id, draft.data.version.body);
        if (!origin.ok) return origin;
        if (!origin.data) return failure("conflict", "The source memo changed. Reopen Research before exporting.");
    }
    const title = draft.data.version.title.replace(/[\\/\x00-\x1f\x7f]/g, "_");
    return ok({ bytes, filename: `${title} - draft r${draft.data.version.revision}.docx` });
}
