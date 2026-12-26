import { createHash } from "node:crypto";
import { z } from "zod";
import type { NoticeTeam, NoticeReviewEvidence, NoticeReviewResult, WorkProductSource, WorkProductDraftInput } from "@northwrit/contracts";
import { checkProjectAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { readStoredDocumentText } from "../documents/documents.service";
import { getPlaybook, PlaybookRequestError } from "../playbooks/playbooks.service";
import { readWorkProductVersion, saveWorkProduct } from "./workProducts.drafts";

type Actor = { projectId: string; userId: string; userEmail?: string };
const quote = (max: number) => z.string().trim().min(1).max(max);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const clause = z.object({ source_index: z.number().int().min(0).max(49), excerpt: quote(1000) }).strict();
export const noticeInput = z.object({
    playbook_id: z.string().uuid(),
    rule_id: quote(100),
    original: clause,
    amendment: clause,
    missing_schedule: quote(200).optional(),
    audit_excerpt: quote(1000).optional(),
    save: z.object({ request_id: z.string().uuid(), preview_sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
}).strict();

const PERIOD = /^The notice period is ([1-9]\d{0,2}) days?\.$/i;
const REPLACEMENT = /^Executed amendment: replace the original notice clause with ([1-9]\d{0,2}) days?\.$/i;
const CEILING = /^The notice period must not exceed ([1-9]\d{0,2}) days?\.$/i;
const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();

function hasUniquePassage(text: string, excerpt: string) {
    const offset = text.indexOf(excerpt);
    return offset !== -1 && text.indexOf(excerpt, offset + 1) === -1;
}

async function readNoticePassage(db: Db, actor: Actor, source: WorkProductSource, excerpt: string, days: number) {
    const text = await readStoredDocumentText(db, { ...actor, documentId: source.document_id, versionId: source.version_id });
    if (text?.status !== "ready" || !text.text || (text.textless_page_count ?? 0) > 0) return null;
    const indexed = normalize(text.text);
    if (!hasUniquePassage(indexed, excerpt)) return null;
    return { indexed, evidence: { source, excerpt, days, text_revision: text.revision } };
}

function describeEvidence(label: string, evidence: NoticeReviewEvidence) {
    const { source, text_revision, excerpt } = evidence;
    return [
        `${label} · ${source.filename}${source.locator ? ` · ${source.locator}` : ""}`,
        `“${excerpt}”`,
        `Document ${source.document_id} · version ${source.version_id} · SHA-256 ${source.content_sha256} · text revision ${text_revision}`,
    ].join("\n");
}

async function readNoticeRule(db: Db, actor: Actor, orgId: string | null, playbookId: string, ruleId: string) {
    try {
        const playbook = await getPlaybook(actor.userId, playbookId, db, actor.userEmail);
        if (playbook.orgId !== orgId) return failure("not_found", "Playbook not found in this Matter’s workspace.");
        if (playbook.role !== "owner") return failure("forbidden", "A playbook owner must share a rule in a Matter report.");
        const rules = [...(playbook.content.rules ?? []), ...playbook.content.topics.flatMap(topic => topic.rules)];
        const matches = rules.filter(rule => rule.id === ruleId);
        const rule = matches[0];
        const criteria = normalize(rule?.standard?.criteria ?? "");
        const ceiling = CEILING.exec(criteria);
        if (matches.length !== 1 || !rule || !ceiling || rule.conditions.length || rule.fallbacks.length ||
            rule.unacceptable.length || rule.actions.length || rule.guidance.trim() || rule.standard?.sampleClauses.length) {
            return failure("validation", "Select an unconditional rule with the standard position “The notice period must not exceed N days.”");
        }
        return ok({
            display: { playbook_id: playbook.id, playbook_name: playbook.name, id: ruleId, name: rule.name,
                criteria, ceiling_days: Number(ceiling[1]) },
            rule: { name: playbook.name, rule },
        });
    } catch (error) {
        if (error instanceof PlaybookRequestError && error.status === 404) return failure("not_found", "Playbook not found.");
        return internalFailure(error);
    }
}

export async function evaluateNotice(db: Db, actor: Actor, productId: string, versionId: string, payload: unknown) {
    const parsed = noticeInput.safeParse(payload);
    if (!parsed.success || parsed.data.original.source_index === parsed.data.amendment.source_index)
        return failure("validation", "Select distinct agreement and amendment versions, exact excerpts and a playbook rule.");
    const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
    if (!access.ok) return failure("not_found", "Matter not found.");
    if (!can(access.projectRole, "content.edit")) return failure("forbidden", "Contract review requires Matter editor access.");
    const draft = await readWorkProductVersion(db, actor, productId, versionId);
    if (!draft.ok) return draft;
    if (draft.data.evidence_status !== "current" || draft.data.work_product.current_version_id !== versionId)
        return failure("conflict", "Reopen the current draft and check its pinned sources.");

    const { original, amendment, playbook_id, rule_id, save } = parsed.data;
    const agreementSource = draft.data.version.sources[original.source_index];
    const amendmentSource = draft.data.version.sources[amendment.source_index];
    if (!agreementSource || !amendmentSource || agreementSource.version_id === amendmentSource.version_id)
        return failure("validation", "Select two distinct pinned source versions.");
    const originalQuote = normalize(original.excerpt);
    const amendmentQuote = normalize(amendment.excerpt);
    const originalTerm = PERIOD.exec(originalQuote);
    const operativeTerm = REPLACEMENT.exec(amendmentQuote) ?? PERIOD.exec(amendmentQuote);
    if (!originalTerm || !operativeTerm)
        return failure("validation", "Use a complete, unconditional notice-period sentence from each source.");

    const orgId = access.project.org_id ?? null;
    const rule = await readNoticeRule(db, actor, orgId, playbook_id, rule_id);
    if (!rule.ok) return rule;
    const [agreement, executed] = await Promise.all([
        readNoticePassage(db, actor, agreementSource, originalQuote, Number(originalTerm[1])),
        readNoticePassage(db, actor, amendmentSource, amendmentQuote, Number(operativeTerm[1])),
    ]);
    if (!agreement || !executed)
        return failure("conflict", "Both exact excerpts must appear once in their selected versions. Check the wording and indexed document text.");
    const missing = parsed.data.missing_schedule ? normalize(parsed.data.missing_schedule) : null;
    const audit = parsed.data.audit_excerpt ? normalize(parsed.data.audit_excerpt) : null;
    if ((missing && !agreement.indexed.includes(missing)) || (audit && !hasUniquePassage(agreement.indexed, audit)))
        return failure("validation", "Enter the schedule name and audit excerpt exactly as they appear in the agreement.");

    const sources = noticeSources(agreementSource, amendmentSource);
    const { data, error } = await db.rpc("capture_work_product_notice_evidence", {
        p_project_id: actor.projectId, p_actor_id: actor.userId, p_actor_email: actor.userEmail ?? null,
        p_playbook_id: playbook_id, p_rule_id: rule_id, p_rule: rule.data.rule,
        p_sources: sources.map((source, index) => ({
            ...source, text_revision: index === 0 ? agreement.evidence.text_revision : executed.evidence.text_revision,
        })),
    });
    if (error?.code === "P0002") return failure("not_found", "Matter not found.");
    if (error?.code === "42501") return failure("forbidden", "Review requires Matter edit access and playbook ownership.");
    if (error?.code === "P0001" || error?.code === "55P03")
        return failure("conflict", "Reopen the playbook and pinned sources. Save the playbook again if its rule is from an older format.");
    if (error) return internalFailure(error);
    const snapshot = data as { rule_sha256: string };
    const selectedRule = { ...rule.data.display, snapshot_sha256: snapshot.rule_sha256 };
    const excess = Math.max(0, executed.evidence.days - selectedRule.ceiling_days);
    const proposed = excess ? amendmentQuote.replace(/\d+ days?/i, `${selectedRule.ceiling_days} ${selectedRule.ceiling_days === 1 ? "day" : "days"}`) : null;
    const finding = { original: agreement.evidence, amendment: executed.evidence, rule: selectedRule, excess_days: excess,
        proposed_wording: proposed, missing_schedule: missing, audit_excerpt: audit };
    const preview_sha256 = digest({ productId, versionId, finding, snapshot });
    if (save && save.preview_sha256 !== preview_sha256)
        return failure("conflict", "The review evidence or rule changed. Preview the finding again before saving.");

    return ok({ finding: { preview_sha256, ...finding }, snapshot, save });
}

function noticeSources(agreementSource: WorkProductSource, amendmentSource: WorkProductSource) {
    return [agreementSource, amendmentSource].map(({ document_id, version_id, content_sha256, locator }) => ({
        document_id, version_id, content_sha256, ...(locator ? { locator } : {}),
    }));
}

// Recompute numeric claims from the pinned excerpts at the worker boundary.
// This is a consistency check, not an independent interpretation of the contract.
export function supportedNoticeFinding(finding: NoticeReviewResult): boolean {
    const { original, amendment, rule } = finding;
    const initial = Number(PERIOD.exec(original.excerpt)?.[1]);
    const operative = Number((REPLACEMENT.exec(amendment.excerpt) ?? PERIOD.exec(amendment.excerpt))?.[1]);
    const ceiling = Number(CEILING.exec(rule.criteria)?.[1]);
    if (initial !== original.days || operative !== amendment.days || ceiling !== rule.ceiling_days) return false;

    const excess = Math.max(0, operative - ceiling);
    if (excess !== finding.excess_days) return false;
    if (!excess) return finding.proposed_wording === null;
    const replacement = ceiling === 1 ? "1 day" : `${ceiling} days`;
    return finding.proposed_wording === amendment.excerpt.replace(/\d+ days?/i, replacement);
}

// Independent, closed set of permissible claims for this deterministic skill.
// Reject added prose as well as changed numbers, substituted citations and extra sources.
export function critiqueNoticeDraft(team: NoticeTeam, finding: NoticeReviewResult, draft: WorkProductDraftInput) {
    const { original, amendment, rule, missing_schedule, audit_excerpt } = finding;
    if (!supportedNoticeFinding(finding)) return "unsupported_claim";
    if (team.critic === "completeness-critic@1" && missing_schedule) return "missing_schedule";
    const evidence = [original, amendment];
    if (draft.sources.length !== 2 || original.source.version_id === amendment.source.version_id ||
        evidence.some(({ source }, index) => {
            const selected = draft.sources[index];
            return selected.document_id !== source.document_id || selected.version_id !== source.version_id ||
                selected.content_sha256 !== source.content_sha256 || (selected.locator ?? "") !== (source.locator ?? "");
        })) return "unsupported_claim";

    const difference = amendment.days - rule.ceiling_days;
    const allowed = [
        difference > 0 ? `Operative notice period exceeds the selected ceiling by ${difference} ${difference === 1 ? "day" : "days"}.`
            : "Operative notice period is within the selected ceiling.",
        describeEvidence("Original agreement clause", original),
        describeEvidence("Reviewer-designated operative amendment", amendment),
        `Playbook rule · ${rule.playbook_name} · ${rule.name}\n“${rule.criteria}”\nPlaybook ${rule.playbook_id} · rule ${rule.id} · snapshot SHA-256 ${rule.snapshot_sha256}`,
    ];
    if (team.comparison) allowed.push(`Change from original (days) · ${amendment.days - original.days}`);
    if (team.drafting === "findings-drafting@1") allowed.push("Findings only. Proposed wording omitted.");
    else if (difference > 0) allowed.push(`Proposed wording for counsel review\n“${finding.proposed_wording}”`);
    else allowed.push("No wording change proposed for this rule.");
    if (missing_schedule) allowed.push(`Unavailable evidence (reported by reviewer) · ${missing_schedule}`);
    if (audit_excerpt) allowed.push(`Counsel follow-up · audit rights outside this notice review\n“${audit_excerpt}”`);
    return draft.body === allowed.join("\n\n") ? "passed" : "unsupported_claim";
}

export function buildNoticeReport(productId: string, versionId: string, requestId: string, finding: NoticeReviewResult,
    drafting: NoticeTeam["drafting"] = "work-product-drafting@1", comparison?: NoticeTeam["comparison"]): WorkProductDraftInput {
    const { rule: selectedRule, excess_days: excess, proposed_wording: proposed, missing_schedule: missing, audit_excerpt: audit } = finding;
    const { playbook_id, id: rule_id } = selectedRule;
    const sources = noticeSources(finding.original.source, finding.amendment.source);
    return {
        request_id: requestId,
        expected_version_id: null,
        title: "Contract notice review",
        scope: `Notice review from Matter Draft ${productId}, revision ${versionId}.`,
        assumptions: "The reviewer designated the operative amendment and selected the applicable rule. The comparison covers a single unconditional notice ceiling." +
            (drafting === "work-product-drafting@1" ? " Proposed wording requires counsel review." : ""),
        sources,
        body: [
            excess ? `Operative notice period exceeds the selected ceiling by ${excess} ${excess === 1 ? "day" : "days"}.` : "Operative notice period is within the selected ceiling.",
            describeEvidence("Original agreement clause", finding.original),
            describeEvidence("Reviewer-designated operative amendment", finding.amendment),
            `Playbook rule · ${selectedRule.playbook_name} · ${selectedRule.name}\n“${selectedRule.criteria}”\nPlaybook ${playbook_id} · rule ${rule_id} · snapshot SHA-256 ${selectedRule.snapshot_sha256}`,
            comparison ? `Change from original (days) · ${finding.amendment.days - finding.original.days}` : "",
            drafting === "findings-drafting@1" ? "Findings only. Proposed wording omitted." :
                proposed ? `Proposed wording for counsel review\n“${proposed}”` : "No wording change proposed for this rule.",
            missing ? `Unavailable evidence (reported by reviewer) · ${missing}` : "",
            audit ? `Counsel follow-up · audit rights outside this notice review\n“${audit}”` : "",
        ].filter(Boolean).join("\n\n"),
    };
}

export async function reviewNoticePeriod(db: Db, actor: Actor, productId: string, versionId: string, payload: unknown): Promise<ServiceResult<NoticeReviewResult>> {
    const result = await evaluateNotice(db, actor, productId, versionId, payload);
    if (!result.ok) return result;
    const { finding, snapshot, save } = result.data;
    if (!save) return ok(finding);
    const report = await saveWorkProduct(db, actor, null, buildNoticeReport(productId, versionId, save.request_id, finding),
        { productId, versionId, snapshot });
    if (!report.ok) return report;
    return ok({ ...finding, saved: report.data });
}
