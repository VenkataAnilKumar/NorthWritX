import { createHash } from "node:crypto";
import { z } from "zod";
import type { ResearchMemo, ResearchMemoPage, ResearchMemoSummary, ResearchPassage, ResearchSourceResult } from "@northwrit/contracts";
import { checkProjectAccess } from "../../lib/access";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { ontarioCollection, ontarioPassages } from "./research.ontario";

const FIXTURE_SOURCE = "synthetic-electronic-agreement";
const fixturePassages: ResearchPassage[] = [
    {
        version_id: "synthetic-electronic-agreement-2024",
        effective_from: "2024-01-01",
        effective_until: "2025-01-01",
        text: "In this synthetic exercise, acceptance may be sent electronically if the offer identifies the receiving address.",
    },
    {
        version_id: "synthetic-electronic-agreement-2025",
        effective_from: "2025-01-01",
        effective_until: "2026-01-01",
        text: "In this synthetic exercise, acceptance may be sent electronically if both parties agreed to use that channel.",
    },
].map(version => ({
    ...version,
    source_id: FIXTURE_SOURCE,
    section_id: "formation",
    title: "Synthetic electronic agreement fixture",
    jurisdiction: "CA-ON" as const,
    source_type: "synthetic_statute" as const,
    content_sha256: createHash("sha256").update(version.text).digest("hex"),
}));

type Actor = { projectId: string; userId: string; userEmail?: string };

export function isResearchFixtureEnabled(projectId: string) {
    return process.env.NODE_ENV !== "production" &&
        isUuid(projectId) && projectId === process.env.NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID &&
        !getOntarioResearchCollection(projectId);
}

export function getOntarioResearchCollection(projectId: string) {
    if (process.env.NODE_ENV !== "production" && isUuid(projectId) &&
        projectId === process.env.NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID) return ontarioCollection;
    return undefined;
}

async function readCollection(db: Db, actor: Actor) {
    const collection = getOntarioResearchCollection(actor.projectId) ? ontarioPassages
        : isResearchFixtureEnabled(actor.projectId) ? fixturePassages : undefined;
    if (!collection) return undefined;
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    return access.ok ? collection : undefined;
}

function validDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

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
): Promise<ServiceResult<ResearchPassage>> {
    const collection = await readCollection(db, actor);
    if (!collection) return failure("not_found", "Research collection not found.");
    const passage = collection.find(version => version.version_id === versionId && version.section_id === sectionId);
    return passage ? ok(passage) : failure("not_found", "Research passage not found.");
}

const memoFields = "id,question,finding,as_of,passage,created_at";
const memoInput = z.object({
    id: z.string().refine(isUuid),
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
    const { id, question, finding, as_of, version_id, section_id } = input.data;
    const selectedVersion = collection.filter(passage => passage.version_id === version_id &&
        passage.effective_from <= as_of && as_of < passage.effective_until);
    const passage = selectedVersion.find(entry => entry.section_id === section_id);
    if (!passage) return failure("conflict", "The selected passage is unavailable on that date.");
    const supportingPassages = selectedVersion.filter(entry => entry.section_id !== section_id);
    // Keep the original primary passage shape for prior memos and idempotent replays.
    const snapshot = supportingPassages.length ? { ...passage, supporting_passages: supportingPassages } : passage;
    const { data, error } = await db.rpc("save_research_memo", {
        p_project_id: actor.projectId, p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null,
        p_memo: { id, question, finding, as_of, passage: snapshot },
    }).single();
    if (error?.code === "P0002") return failure("not_found", "Matter or memo not found.");
    if (error?.code === "42501") return failure("forbidden", "Saving a memo requires Matter editor access.");
    if (error?.code === "P0001") return failure("conflict", "The memo request was already used. Reload before saving again.");
    if (error) return internalFailure(error);
    const saved = data as ResearchMemo;
    return ok({
        id: saved.id, question: saved.question, finding: saved.finding,
        as_of: saved.as_of, passage: saved.passage, created_at: saved.created_at,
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
    if (!isUuid(id) || !(await readCollection(db, actor))) return failure("not_found", "Research memo not found.");
    const { data, error } = await db.from("research_memos").select(memoFields)
        .eq("project_id", actor.projectId).eq("id", id).maybeSingle();
    if (error) return internalFailure(error);
    return data ? ok(data as ResearchMemo) : failure("not_found", "Research memo not found.");
}
