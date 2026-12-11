import { createHash } from "node:crypto";
import type { ResearchPassage, ResearchSourceResult } from "@northwrit/contracts";
import { checkProjectAccess } from "../../lib/access";
import { failure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";

const FIXTURE_SOURCE = "synthetic-electronic-agreement";
const versions: ResearchPassage[] = [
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
    jurisdiction: "CA-ON",
    source_type: "synthetic_statute",
    content_sha256: createHash("sha256").update(version.text).digest("hex"),
}));

type Actor = { projectId: string; userId: string; userEmail?: string };

export function isResearchFixtureEnabled(projectId: string) {
    return process.env.NODE_ENV !== "production" &&
        isUuid(projectId) && projectId === process.env.NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID;
}

async function canReadFixture(db: Db, actor: Actor) {
    if (!isResearchFixtureEnabled(actor.projectId)) return false;
    return (await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db)).ok;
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
    if (!(await canReadFixture(db, actor))) return failure("not_found", "Research collection not found.");
    const { jurisdiction, sourceId, asOf } = scope;
    if (typeof jurisdiction !== "string" || typeof sourceId !== "string" || !validDate(asOf))
        return failure("validation", "Provide a jurisdiction, source identifier and as-of date in YYYY-MM-DD format.");
    if (jurisdiction !== "CA-ON" || sourceId !== FIXTURE_SOURCE)
        return ok({ status: "out_of_scope", passages: [] });
    const passage = versions.find(version => version.effective_from <= asOf && asOf < version.effective_until);
    return passage
        ? ok({ status: "available", passages: [passage] })
        : ok({ status: "unavailable_version", passages: [] });
}

export async function readResearchPassage(
    db: Db,
    actor: Actor,
    versionId: string,
    sectionId: string,
): Promise<ServiceResult<ResearchPassage>> {
    if (!(await canReadFixture(db, actor))) return failure("not_found", "Research collection not found.");
    const passage = versions.find(version => version.version_id === versionId && version.section_id === sectionId);
    return passage ? ok(passage) : failure("not_found", "Research passage not found.");
}
