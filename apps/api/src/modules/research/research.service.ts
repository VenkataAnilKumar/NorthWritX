import { memoOperation, scenario, exportMemo } from "./research.drafting";
export { handleMemoDraft, memoPilot } from "./research.drafting";
import { z } from "zod";
import type {
    ResearchAssessment, ResearchAssessmentInput, ResearchAssessmentPage, ResearchEvidenceRef,
    ResearchMemo, ResearchMemoPage, ResearchMemoSummary, ResearchPassage, ResearchSourceResult,
} from "@northwrit/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { claimContext } from "../../lib/claimContext";
import { isUuid } from "../../lib/uuid";
import { ontarioPassages } from "./research.ontario";
import { type Actor, getOntarioResearchCollection, readCollection, validDate } from "./research.collection";
export { getOntarioResearchCollection, isResearchFixtureEnabled } from "./research.collection";
export { researchFiling, handleResearchFiling } from "./research.filing";
export { handleResearchRun, listResearchRuns, readResearchRun, startResearchRun, decideResearchRun } from "./research.runs";

export async function listResearchPassages(
    db: Db,
    actor: Actor,
    scope: { jurisdiction: unknown; sourceId: unknown; asOf: unknown },
): Promise<ServiceResult<ResearchSourceResult>> {
    const collection = await readCollection(db, actor);
    if (!collection) return failure("not_found", "Research collection not found.");
    const { jurisdiction, sourceId, asOf } = scope;
    if (typeof jurisdiction !== "string" || typeof sourceId !== "string" || !validDate(asOf))
        return failure("validation", "Provide a jurisdiction, source identifier and as-of date in YYYY-MM-DD format.");
    if (jurisdiction !== "CA-ON" || !collection.some(passage => passage.source_id === sourceId))
        return ok({ status: "out_of_scope", passages: [] });
    const passages = collection.filter(passage => passage.source_id === sourceId &&
        passage.effective_from <= asOf && asOf < passage.effective_until);
    return passages.length
        ? ok({ status: "available", passages })
        : ok({ status: "unavailable_version", passages: [] });
}

export async function readResearchPassage(
    db: Db,
    actor: Actor,
    versionId: string,
    sectionId: string,
    digest?: unknown,
): Promise<ServiceResult<ResearchPassage>> {
    const collection = await readCollection(db, actor);
    if (!collection) return failure("not_found", "Research collection not found.");
    const passage = collection.find(version => version.version_id === versionId && version.section_id === sectionId);
    return passage && (digest === undefined || digest === passage.content_sha256)
        ? ok(passage) : failure("not_found", "Research passage not found.");
}

const memoFields = "id,question,finding,as_of,passage,created_at,based_on_memo_id";
const memoInput = z.object({
    id: z.string().refine(isUuid),
    based_on_memo_id: z.string().refine(isUuid).optional(),
    question: z.string().trim().min(1).max(1000),
    finding: z.string().trim().min(1).max(20000),
    as_of: z.string().refine(validDate),
    version_id: z.string().max(100),
    section_id: z.string().max(100),
}).strict();

export async function saveResearchMemo(db: Db, actor: Actor, body: unknown): Promise<ServiceResult<ResearchMemo>> {
    const collection = await readCollection(db, actor);
    if (!collection) return failure("not_found", "Research collection not found.");
    const input = memoInput.safeParse(body);
    if (!input.success) return failure("validation", "Provide a question, finding, as-of date, and selected passage.");
    const { id, question, finding, as_of, version_id, section_id, based_on_memo_id } = input.data;
    const selectedVersion = collection.filter(passage => passage.version_id === version_id &&
        passage.effective_from <= as_of && as_of < passage.effective_until);
    const passage = selectedVersion.find(entry => entry.section_id === section_id);
    if (!passage) return failure("conflict", "The selected passage is unavailable on that date.");
    const supportingPassages = selectedVersion.filter(entry => entry.section_id !== section_id);
    // Keep the original primary passage shape for prior memos and idempotent replays.
    const snapshot = supportingPassages.length ? { ...passage, supporting_passages: supportingPassages } : passage;
    const { data, error } = await db.rpc("save_research_memo", {
        p_project_id: actor.projectId, p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null,
        p_memo: { id, question, finding, as_of, passage: snapshot, based_on_memo_id },
    }).single();
    if (error?.code === "P0002") return failure("not_found", "Matter or memo not found.");
    if (error?.code === "42501") return failure("forbidden", "Saving a memo requires Matter editor access.");
    if (error?.code === "P0001") return failure("conflict", "The memo request or predecessor scope changed. A successor needs a different as-of date in the same collection.");
    if (error) return internalFailure(error);
    const saved = data as ResearchMemo;
    return ok({
        id: saved.id, question: saved.question, finding: saved.finding,
        as_of: saved.as_of, passage: saved.passage, created_at: saved.created_at, based_on_memo_id: saved.based_on_memo_id ?? null,
    });
}

const memoPageSize = 50;

export async function listResearchMemos(
    db: Db, actor: Actor, before: unknown,
): Promise<ServiceResult<ResearchMemoPage>> {
    if (!(await readCollection(db, actor))) return failure("not_found", "Research collection not found.");
    let query = db.from("research_memos").select("id,question,as_of,created_at").eq("project_id", actor.projectId);
    if (before !== undefined) {
        if (typeof before !== "string" || !isUuid(before)) return failure("validation", "Invalid memo page cursor.");
        const { data: cursor, error } = await db.from("research_memos").select("id,created_at")
            .eq("project_id", actor.projectId).eq("id", before).maybeSingle();
        if (error) return internalFailure(error);
        if (!cursor) return failure("not_found", "Memo page cursor not found.");
        // The timestamp and ID come from the scoped row, including full
        // timestamp precision for memos saved in the same millisecond.
        query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`);
    }
    const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(memoPageSize + 1);
    if (error) return internalFailure(error);
    const rows = data as ResearchMemoSummary[];
    const items = rows.slice(0, memoPageSize);
    return ok({ items, next_cursor: rows.length > memoPageSize ? items[items.length - 1].id : null });
}

export async function readResearchMemo(db: Db, actor: Actor, id: string): Promise<ServiceResult<ResearchMemo>> {
    const collection = isUuid(id) && await readCollection(db, actor);
    if (!collection) return failure("not_found", "Research memo not found.");
    const { data, error } = await db.from("research_memos").select(memoFields)
        .eq("project_id", actor.projectId).eq("id", id).maybeSingle();
    if (error) return internalFailure(error);
    if (!data) return failure("not_found", "Research memo not found.");
    const memo = data as ResearchMemo;
    if (memo.passage.source_type !== "ontario_statute") return ok(memo);
    const unavailable: string[] = [];
    function checkSnapshot(passage: ResearchPassage) {
        if (collection && collection.some(candidate => matchesEvidence(candidate, passage))) return passage;
        unavailable.push(passage.section_id);
        return { ...passage, text: "" };
    }
    const { supporting_passages: supporting, ...primary } = memo.passage;
    const passage = { ...checkSnapshot(primary), supporting_passages: supporting?.map(checkSnapshot) };
    return ok(unavailable.length ? { ...memo, passage, unavailable_sections: unavailable } : memo);
}

const evidenceInput = z.object({
    source_id: z.string().min(1).max(100),
    version_id: z.string().min(1).max(100),
    section_id: z.string().min(1).max(100),
    content_sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const assessmentInput = z.object({
    id: z.string().refine(isUuid),
    claim: z.string().trim().min(1).max(2000),
    rationale: z.string().trim().min(1).max(4000),
    state: z.enum(["verified", "unverified", "contradicted"]),
    evidence: z.array(evidenceInput).max(5),
}).strict();

type AssessmentRow = ResearchAssessmentInput & { claim_context: string | null; reviewer_id: string | null; created_at: string };
const assessmentFields = "id,reviewer_id,created_at,claim,claim_context,rationale,state,evidence";

function matchesEvidence(passage: ResearchPassage, ref: ResearchEvidenceRef) {
    return passage.source_id === ref.source_id && passage.version_id === ref.version_id &&
        passage.section_id === ref.section_id && passage.content_sha256 === ref.content_sha256;
}

function evidenceAvailable(memo: ResearchMemo, references: ResearchEvidenceRef[]) {
    const pinned = [memo.passage, ...(memo.passage.supporting_passages ?? [])];
    return references.every(ref => pinned.some(passage => matchesEvidence(passage, ref)) &&
        ontarioPassages.some(passage => matchesEvidence(passage, ref)));
}

async function readOntarioMemo(db: Db, actor: Actor, memoId: string): Promise<ServiceResult<ResearchMemo>> {
    if (!getOntarioResearchCollection(actor.projectId)) return failure("not_found", "Research memo not found.");
    const memo = await readResearchMemo(db, actor, memoId);
    if (memo.ok && memo.data.passage.source_type !== "ontario_statute")
        return failure("not_found", "Research memo not found.");
    return memo;
}

export async function saveResearchAssessment(
    db: Db, actor: Actor, memoId: string, body: unknown,
): Promise<ServiceResult<ResearchAssessment>> {
    const memo = await readOntarioMemo(db, actor, memoId);
    if (!memo.ok) return memo;
    const input = assessmentInput.safeParse(body);
    if (!input.success) return failure("validation", "Provide a claim, assessment, rationale and exact evidence references.");
    const review = input.data;
    const context = claimContext(memo.data.finding, review.claim);
    if (!context) return failure("validation", "Copy an exact claim with enough surrounding words to identify it in the saved finding.");
    if (review.state !== "unverified" && !review.evidence.length)
        return failure("validation", "Select evidence for a Verified or Contradicted assessment.");
    if (new Set(review.evidence.map(ref => ref.section_id)).size !== review.evidence.length)
        return failure("validation", "Select each evidence passage only once.");
    if (!evidenceAvailable(memo.data, review.evidence))
        return failure("conflict", "Cited evidence is unavailable. Reload the memo before assessing it.");

    const { data, error } = await db.rpc("save_research_assessment", {
        p_project_id: actor.projectId, p_memo_id: memoId, p_actor_id: actor.userId,
        p_actor_email: actor.userEmail ?? null, p_review: { ...review, claim_context: context },
    }).select(assessmentFields).single();
    if (error?.code === "P0002") return failure("not_found", "Research memo or assessment not found.");
    if (error?.code === "42501") return failure("forbidden", "Saving an assessment requires Matter editor access.");
    if (error?.code === "55P03") return failure("conflict", "Matter access is changing. Reload the memo before assessing it.");
    if (error?.code === "P0001") return failure("conflict", "The claim or request changed. Reload the memo before assessing it.");
    if (error) return internalFailure(error);
    return ok(data as AssessmentRow);
}

export async function listResearchAssessments(
    db: Db, actor: Actor, memoId: string, before: unknown,
): Promise<ServiceResult<ResearchAssessmentPage>> {
    const memo = await readOntarioMemo(db, actor, memoId);
    if (!memo.ok) return memo;
    let query = db.from("research_assessments").select(assessmentFields).eq("memo_id", memoId);
    if (before !== undefined) {
        if (typeof before !== "string" || !isUuid(before)) return failure("validation", "Invalid assessment page cursor.");
        const { data: cursor, error } = await db.from("research_assessments").select("id,created_at")
            .eq("memo_id", memoId).eq("id", before).maybeSingle();
        if (error) return internalFailure(error);
        if (!cursor) return failure("not_found", "Assessment page cursor not found.");
        query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`);
    }
    const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(memoPageSize + 1);
    if (error) return internalFailure(error);
    const rows = data as AssessmentRow[];
    const items = rows.slice(0, memoPageSize).map((row): ResearchAssessment => evidenceAvailable(memo.data, row.evidence)
        ? { ...row, claim_context: row.claim_context ?? claimContext(memo.data.finding, row.claim) }
        : { id: row.id, reviewer_id: row.reviewer_id, created_at: row.created_at, state: "unavailable", historical_state: row.state });
    return ok({ items, next_cursor: rows.length > memoPageSize ? items[items.length - 1].id : null });
}

export async function liveMemo(db: Db, actor: Actor, action: "list" | "start" | "read" | "decide",
    id?: string, body?: unknown) {
    const sources = await listResearchPassages(db, actor, {
        jurisdiction: scenario.jurisdiction, sourceId: scenario.source_id, asOf: scenario.as_of,
    });
    if (!sources.ok) return sources;
    return memoOperation(db, actor, sources.data.passages, action, id, body);
}

export function approvedMemoFile(db: Db, actor: Actor, id: string, checkpoint: string) {
    return exportMemo(() => liveMemo(db, actor, "read", id), checkpoint);
}

// A working copy is shared with the Matter. Its private run stays with the
// designated reviewer. A stale origin must not authorize a draft export.
export async function currentMemoOrigin(db: Db, actor: Actor, productId: string, body: string): Promise<ServiceResult<boolean>> {
    const passages = await readCollection(db, actor);
    if (!passages || passages.length !== 5 || !passages.every(p => p.source_type === "ontario_statute" &&
        body.includes(p.text)) || !body.includes("© King's Printer for Ontario, 2000. This reproduction is not an official version."))
        return ok(false);
    const { data, error } = await db.rpc("research_folio_current", {
        p_project: actor.projectId, p_actor: actor.userId, p_product: productId, p_catalog: passages,
    });
    return error ? internalFailure(error) : ok(data === true);
}
