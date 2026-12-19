import { createHash } from "node:crypto";
import type { ResearchPassage } from "@northwrit/contracts";
import { checkProjectAccess } from "../../lib/access";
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

export type Actor = { projectId: string; userId: string; userEmail?: string };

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

export function resolveCollection(projectId: string) {
    return getOntarioResearchCollection(projectId) ? ontarioPassages
        : isResearchFixtureEnabled(projectId) ? fixturePassages : undefined;
}

export async function readCollection(db: Db, actor: Actor) {
    const collection = resolveCollection(actor.projectId);
    if (!collection) return undefined;
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    return access.ok ? collection : undefined;
}

export function validDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
