import { z } from "zod";
import type { MemoDraftRun, MemoDraftVersion, ResearchPassage } from "@northwrit/contracts";
import { dbJobsEnabled } from "../../lib/dbq/runner";
import type { Db, DbJobHandler } from "../../lib/dbq/types";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isUuid } from "../../lib/uuid";
import { getOntarioResearchCollection, resolveCollection, type Actor } from "./research.collection";
import { generateMemo } from "./research.inference";
import { renderMemo } from "./research.memoDocx";

export const scenario = {
    "question": "Can an offer and acceptance be expressed electronically in Ontario, and what limits apply?",
    "facts": "Two private Ontario businesses negotiate an ordinary services agreement. The supplier emails an offer inviting a reply to a named address. The buyer replies there with unqualified acceptance. Both agreed to email and neither required another method.",
    "jurisdiction": "CA-ON",
    "as_of": "2026-11-27",
    "source_id": "on-eca-2000"
};
const sectionIds = ["19", "3-1", "26", "28", "31"];
const headings = ["Rule", "Analysis and conclusion", "Consent", "Other law", "Prescribed requirements", "Excluded documents"];
const sourceIndexes = [0, 0, 1, 2, 3, 4];
const paragraph = z.string().trim().min(3).max(1200).regex(/^[^\u0000-\u001f\uD800-\uDFFF\ufffe\uffff]+$/u)
    .refine(text => !/(?:https?:|www\.|§|\[\d|\b(?:sections?|ss?\.)\s*\d)/i.test(text));

const gate = { revision: z.number().int().min(1).max(5), checkpoint: z.string().regex(/^[a-f0-9]{64}$/) };
const decision = z.discriminatedUnion("action", [
    z.object({ action: z.literal("draft"), ...gate }).strict(),
    z.object({ action: z.literal("folio"), ...gate }).strict(),
    z.object({ action: z.literal("approve"), ...gate }).strict(),
    z.object({ action: z.literal("revise"), ...gate, analysis: paragraph }).strict(),
    z.object({ action: z.literal("assess"), ...gate, checks: z.array(z.object({
        state: z.enum(["verified", "unverified", "contradicted"]), rationale: z.string().trim().min(3).max(1000),
    }).strict()).length(6) }).strict(),
    z.object({ action: z.literal("cancel") }).strict(),
    z.object({ action: z.literal("retry") }).strict(),
]);
const start = z.object({ id: z.string().uuid(), question: z.literal(scenario.question), facts: z.literal(scenario.facts),
    as_of: z.literal(scenario.as_of), jurisdiction: z.literal(scenario.jurisdiction), source_id: z.literal(scenario.source_id) }).strict();

function profile() {
    const project = process.env.NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID;
    const org = process.env.NORTHWRIT_MEMO_ORG_ID;
    const actor = process.env.NORTHWRIT_MEMO_REVIEWER_ID;
    if (!project || !getOntarioResearchCollection(project) || !org || !isUuid(org) || !actor || !isUuid(actor) ||
        org.toLowerCase() === process.env.NORTHWRIT_SHIELD_ORG_ID?.trim().toLowerCase()) return null;
    const enabled = process.env.NORTHWRIT_MEMO_MODEL === "ollama/qwen2.5:3b" &&
        process.env.LOG_RAW_LLM_STREAM !== "true" && !process.env.RAW_LLM_STREAM_LOG_DIR?.trim();
    return { project, org, actor, enabled };
}

export function memoPilot(project: string, org: string | null, actor: string) {
    const config = profile();
    return config?.project === project && config.org === org && config.actor === actor;
}

export function memoVersion(analysis: string, passages: ResearchPassage[]): MemoDraftVersion {
    const texts = passages.map(p => p.text);
    texts.splice(1, 0, paragraph.parse(analysis));
    const claims = texts.map((text, i) => ({ text, heading: headings[i], source: sourceIndexes[i] }));
    const citations = passages.map(p => {
        if (p.source_type !== "ontario_statute") throw new Error("Unexpected research source");
        return p.provenance.section_label;
    });
    const finding = ["Facts", scenario.facts, "Issue", scenario.question,
        ...claims.flatMap(({ heading, text, source }, index) => [
            (index === 2 ? "Limitations\n" : "") + heading + " · " + citations[source], text,
        ]), "Table of authorities", passages[0].title + " · " + citations.join(", "),
        "Scope · Selected provisions only. The analysis addresses form alone. Check other applicable law, regulations and exclusions before relying on it.",
        "© King's Printer for Ontario, 2000. This reproduction is not an official version.",
    ].join("\n\n");
    return { claims, finding };
}

function evidence(passages: ResearchPassage[]) {
    if (passages.length !== 5 || passages.some((p, i) => p.section_id !== sectionIds[i] ||
        p.source_type !== "ontario_statute" || p.source_id !== scenario.source_id ||
        p.version_id !== passages[0].version_id || p.jurisdiction !== scenario.jurisdiction)) return null;
    return { ...scenario, version_id: passages[0].version_id, evidence: passages.map(
        ({ source_id, section_id, version_id, content_sha256 }) => ({ source_id, section_id, version_id, content_sha256 })) };
}

export async function memoOperation(db: Db, actor: Actor, passages: ResearchPassage[], operation: "list" | "start" | "read" | "decide",
    runId?: string, body?: unknown): Promise<ServiceResult<MemoDraftRun | { scenario: typeof scenario; runs: unknown; enabled: boolean }>> {
    const config = profile();
    if (!config || actor.projectId !== config.project || actor.userId !== config.actor)
        return failure("not_found", "Memo pilot unavailable.");
    const pinned = evidence(passages);
    let action: string = operation;
    let input: object = {};
    if (operation === "start") {
        const parsed = start.safeParse(body);
        if (!parsed.success) return failure("validation", "Only the Ontario email scenario is in scope.");
        if (!pinned) return failure("conflict", "All five provisions must be available.");
        runId = parsed.data.id;
    }
    if (operation !== "list" && !isUuid(runId ?? "")) return failure("not_found", "Unknown run.");
    if (operation === "decide") {
        const parsed = decision.safeParse(body);
        if (!parsed.success) return failure("validation", "Check the revision, assessments and text. Citations are added automatically.");
        action = parsed.data.action;
        if (action === "draft" && (!config.enabled || !dbJobsEnabled())) return failure("unavailable", "Local drafting is paused.");
        if (parsed.data.action === "revise") {
            if (!pinned) return failure("conflict", "Source coverage changed.");
            input = { revision: parsed.data.revision, checkpoint: parsed.data.checkpoint, draft: memoVersion(parsed.data.analysis, passages) };
        } else input = parsed.data;
    }
    const { data, error } = await db.rpc("research_memo_workspace", {
        p_project: config.project, p_org: config.org, p_actor: actor.userId, p_action: action,
        p_id: runId ?? null, p_data: input, p_case: pinned, p_catalog: pinned ? passages : [], p_enabled: config.enabled,
    });
    if (error?.code === "P0002" || error?.code === "42501") return failure("not_found", "Unknown run.");
    if (error?.code === "P0001" || error?.code === "55P03") return failure("conflict", "The decision, sources or permissions changed. Reopen the run.");
    if (error) return internalFailure(error);
    if (operation === "list") return ok({ scenario, runs: data, enabled: config.enabled && dbJobsEnabled() });
    return ok(data as MemoDraftRun);
}

export async function exportMemo(read: () => ReturnType<typeof memoOperation>, checkpoint: string): Promise<ServiceResult<Buffer>> {
    const current = async () => {
        const result = await read();
        return result.ok && "status" in result.data && result.data.status === "completed" &&
            result.data.checkpoint === checkpoint && result.data.passages.length === 5 ? result.data : null;
    };
    const run = await current();
    const stale = () => failure("conflict", "Reopen the current approval before exporting.");
    if (!run) return stale();
    const file = await renderMemo(run);
    return await current() ? ok(file) : stale();
}

export const handleMemoDraft: DbJobHandler = async (db, job) => {
    if (!job.claimed_at) throw new Error("Missing memo lease");
    const config = profile();
    const collection = config ? resolveCollection(config.project) ?? [] : [];
    const step = async (action: string, value: object = {}) => {
        const active = profile();
        const { data, error } = await db.rpc("research_ai_run", {
            p_project: config?.project ?? null, p_org: config?.org ?? null, p_actor: config?.actor ?? null,
            p_action: action, p_id: job.id, p_data: { ...value, attempt: job.attempts, claimed_at: job.claimed_at },
            p_case: null, p_catalog: collection,
            p_enabled: Boolean(active?.enabled && config?.enabled && active.project === config.project &&
                active.actor === config.actor && active.org === config.org),
        });
        if (error) throw new Error("Memo lease check failed");
        return data;
    };
    const input = await step("take");
    if (!input) return;
    if (!config || !evidence(collection) || Object.entries(scenario).some(([key, value]) => input[key] !== value)) {
        await step("fail", { reason: "denied" });
        return;
    }
    const payload = JSON.stringify({ ...scenario, rule: collection[0].text });
    await generateMemo(payload, step, text => memoVersion(text, collection));
};
