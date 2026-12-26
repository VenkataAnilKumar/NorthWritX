"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import type { NoticeReviewEvidence, NoticeReviewInput, NoticeReviewResult, WorkProductVersion } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FORM_CONTROL_GLASS_CLASS, FormTextInput, FieldLabel } from "@/app/components/ui/form-field";
import { ModalTextarea } from "@/app/components/modals/ModalTextarea";
import { getDocumentFileUrl, listPlaybooks, noticeRunApi, reviewDraftNotice, type Playbook } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { NoticeTeamFields, readTeam } from "../agents/NoticeTeam";
import { NoticeRuns } from "./NoticeRuns";

function Evidence({ label, item }: { label: string; item: NoticeReviewEvidence }) {
    const { source, excerpt } = item;
    return <div className="min-w-0 space-y-1">
        <h5 className="font-medium">{label}</h5>
        <blockquote className="break-words [overflow-wrap:anywhere]">{excerpt}</blockquote>
        <a className="break-words text-muted-foreground underline [overflow-wrap:anywhere]" target="_blank" rel="noreferrer"
            href={getDocumentFileUrl(source.document_id, source.version_id)}>
            {source.filename} · v{source.version_number ?? "?"}
        </a>
        {source.locator && <p className="break-words text-muted-foreground [overflow-wrap:anywhere]">{source.locator}</p>}
    </div>;
}

export function DraftNoticeReview({ projectId, workspace, version, disabled, onOpenReport, intakeMatter, initialTeam }: {
    initialTeam?: string | string[];
    intakeMatter?: string;
    projectId: string;
    workspace: string;
    version: WorkProductVersion;
    disabled: boolean;
    onOpenReport: (id: string) => void;
}) {
    const id = useId();
    const [team, setTeam] = useState(() => readTeam(initialTeam));
    const [playbooks, setPlaybooks] = useState<Playbook[] | null>(null);
    const [playbookId, setPlaybookId] = useState("");
    const [result, setResult] = useState<NoticeReviewResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [runId, setRunId] = useState<string | null>(null);
    const requestId = useRef<string | null>(null);
    const pending = useRef<NoticeReviewInput | null>(null);
    const lock = useRef(false);
    const playbook = playbooks?.find(item => item.id === playbookId);
    const rules = playbook ? [...(playbook.content.rules ?? []), ...playbook.content.topics.flatMap(topic => topic.rules)] : [];

    async function loadPlaybooks() {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            setPlaybooks((await listPlaybooks(workspace)).filter(item => item.role === "owner"));
        } catch (cause) {
            setError(userFacingApiError(cause, "Could not load playbooks. Try again."));
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }

    function discardPreview() {
        requestId.current = null;
        pending.current = null;
        setResult(null);
        setError("");
    }

    async function run(input: NoticeReviewInput) {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            setResult(await reviewDraftNotice(projectId, version.work_product_id, version.id, input));
        } catch (cause) {
            setError(userFacingApiError(cause, "Could not finish the contract notice review. Try again."));
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }

    function preview(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (disabled || lock.current) return;
        const fields = new FormData(event.currentTarget);
        const field = (name: string) => String(fields.get(name) ?? "").trim();
        const request: NoticeReviewInput = {
            playbook_id: playbookId,
            rule_id: field("rule"),
            original: { source_index: Number(field("agreement")), excerpt: field("original") },
            amendment: { source_index: Number(field("amendment")), excerpt: field("operative") },
            ...(field("schedule") ? { missing_schedule: field("schedule") } : {}),
            ...(field("audit") ? { audit_excerpt: field("audit") } : {}),
        };
        discardPreview();
        pending.current = request;
        void run(request);
    }

    async function prepare() {
        if (disabled || !team || !result || !pending.current || lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            const scope = { ...pending.current };
            delete scope.save;
            requestId.current ??= crypto.randomUUID();
            const prepared = await noticeRunApi(projectId, version.work_product_id, version.id).start({
                request_id: requestId.current, preview_sha256: result.preview_sha256, scope,
                ...(intakeMatter !== undefined && { intake: {
                    goal: "check_notice_ceiling", output: "private_report", team,
                    project_id: projectId, product_id: version.work_product_id, version_id: version.id,
                    original_version_id: result.original.source.version_id,
                    amendment_version_id: result.amendment.source.version_id,
                    rule_sha256: result.rule.snapshot_sha256,
                } }),
            });
            discardPreview();
            setPlaybooks(null);
            setPlaybookId("");
            setRunId(prepared.id);
        } catch (cause) {
            setError(userFacingApiError(cause, "Could not start preparation. Try again."));
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }

    function save() {
        if (disabled || !result || !pending.current || lock.current) return;
        pending.current.save ??= { request_id: crypto.randomUUID(), preview_sha256: result.preview_sha256 };
        void run(pending.current);
    }

    return <GlassCardUI><section aria-label="Contract Intelligence" className="min-w-0 space-y-4 p-5" aria-busy={busy}>
        <h3 className="text-base font-medium">Contract Intelligence</h3>
        {!playbooks && <PillButtonUI tone="white" disabled={disabled || busy} onClick={() => void loadPlaybooks()}>
            {busy ? "Loading playbooks…" : "Review contract notice"}
        </PillButtonUI>}
        {playbooks && <PillButtonUI tone="white" disabled={busy} onClick={() => {
            discardPreview();
            setPlaybooks(null);
            setPlaybookId("");
        }}>Close notice review</PillButtonUI>}
        {playbooks && !playbooks.length && <>
            <p className="text-sm text-muted-foreground">Create a playbook in this workspace or ask its owner to run this review.</p>
            <PillButtonUI tone="white" disabled={disabled || busy} onClick={() => void loadPlaybooks()}>Reload playbooks</PillButtonUI>
        </>}
        {!!playbooks?.length && <form onSubmit={preview} onChange={discardPreview} aria-describedby={`${id}-format`}>
            <p id={`${id}-format`} className="mb-3 text-sm text-muted-foreground">
                Confirm that the selected amendment governs. Paste the full notice sentences, such as
                “The notice period is 30 days.” Select a standard rule written as “The notice period must not exceed 45 days.”
            </p>
            <fieldset disabled={disabled || busy} className="min-w-0 space-y-3 disabled:opacity-70">
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0"><FieldLabel htmlFor={`${id}-playbook`}>Playbook</FieldLabel>
                        <select id={`${id}-playbook`} className={FORM_CONTROL_GLASS_CLASS} value={playbookId} required onChange={event => setPlaybookId(event.target.value)}>
                            <option value="">Choose a playbook</option>
                            {playbooks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                    </div>
                    <div className="min-w-0"><FieldLabel htmlFor={`${id}-rule`}>Notice rule</FieldLabel>
                        <select key={playbookId} id={`${id}-rule`} name="rule" className={FORM_CONTROL_GLASS_CLASS} disabled={!playbook} required>
                            <option value="">Choose a rule</option>
                            {rules.map((rule, index) => rule.id && <option key={index} value={rule.id}>{rule.name}</option>)}
                        </select>
                    </div>
                    {([{ name: "agreement", label: "Original agreement", field: "original", quote: "Original notice sentence" },
                        { name: "amendment", label: "Operative amendment", field: "operative", quote: "Operative notice sentence" }]).map(item => (
                        <div className="min-w-0 space-y-2" key={item.name}>
                            <div><FieldLabel htmlFor={`${id}-${item.name}`}>{item.label}</FieldLabel>
                                <select id={`${id}-${item.name}`} name={item.name} className={FORM_CONTROL_GLASS_CLASS} required>
                                    <option value="">Choose a pinned version</option>
                                    {version.sources.map((source, index) => <option key={source.version_id} value={String(index)}>
                                        {source.filename} · v{source.version_number ?? "?"}{source.locator ? ` · ${source.locator}` : ""}
                                    </option>)}
                                </select>
                            </div>
                            <div><FieldLabel htmlFor={`${id}-${item.field}`}>{item.quote}</FieldLabel>
                                <ModalTextarea id={`${id}-${item.field}`} name={item.field} maxLength={1000} required />
                            </div>
                        </div>
                    ))}
                </div>
                <div><FieldLabel htmlFor={`${id}-schedule`}>Missing schedule named in the agreement (optional)</FieldLabel>
                    <FormTextInput id={`${id}-schedule`} name="schedule" maxLength={200} />
                </div>
                <div><FieldLabel htmlFor={`${id}-audit`}>Audit rights passage for counsel (optional)</FieldLabel>
                    <ModalTextarea id={`${id}-audit`} name="audit" maxLength={1000} />
                </div>
                <PillButtonUI tone="white" type="submit">Preview notice finding</PillButtonUI>
            </fieldset>
        </form>}
        {busy && <p role="status" className="text-sm text-muted-foreground">Working on the contract notice review…</p>}
        {error && <p role="alert" className="break-words text-sm [overflow-wrap:anywhere]">{error}</p>}
        {result && <div aria-label="Notice finding" className="space-y-4 text-sm">
            <h4 className="font-medium">{result.excess_days
                ? `Operative notice period exceeds the ceiling by ${result.excess_days} ${result.excess_days === 1 ? "day" : "days"}`
                : "Operative notice period is within the ceiling"}</h4>
            <div className="grid gap-3 sm:grid-cols-2">
                <Evidence label="Original agreement clause" item={result.original} />
                <Evidence label="Operative amendment" item={result.amendment} />
            </div>
            <div className="min-w-0 space-y-1 break-words [overflow-wrap:anywhere]">
                <h5 className="font-medium">{result.rule.playbook_name} · {result.rule.name}</h5>
                <blockquote>{result.rule.criteria}</blockquote>
                <p className="text-xs text-muted-foreground">Rule snapshot SHA-256 {result.rule.snapshot_sha256}</p>
            </div>
            {result.proposed_wording && (intakeMatter === undefined || team?.drafting === "work-product-drafting@1") && <div className="space-y-1">
                <h5 className="font-medium">Proposed wording for counsel review</h5>
                <blockquote className="break-words [overflow-wrap:anywhere]">{result.proposed_wording}</blockquote>
            </div>}
            {result.missing_schedule && <p className="break-words [overflow-wrap:anywhere]">Unavailable evidence (reported by reviewer) · {result.missing_schedule}</p>}
            {result.audit_excerpt && <div className="space-y-1">
                <h5 className="font-medium">Counsel follow-up · audit rights</h5>
                <blockquote className="break-words [overflow-wrap:anywhere]">{result.audit_excerpt}</blockquote>
            </div>}
            {result.saved ? <div className="space-y-2">
                <p role="status">Draft review report saved.</p>
                <PillButtonUI tone="white" disabled={disabled || busy} onClick={() => onOpenReport(result.saved!.work_product.id)}>Open saved report</PillButtonUI>
            </div> : intakeMatter !== undefined ? <div className="space-y-2 [overflow-wrap:anywhere]">
                <h5 className="font-medium">Confirm the handoff</h5>
                <p>{intakeMatter} · {version.title} · Revision {version.revision}</p>
                {team ? <NoticeTeamFields team={team} disabled={disabled || busy} change={next => {
                    requestId.current = null;
                    setTeam(next);
                    setError("");
                }} /> : <p role="alert">Unknown team selection. Choose a team in Agents and reopen this draft.</p>}
                <p>Confirm that the selected amendment governs. The team checks this finding without a model call.
                    The report stays private until you save it to the Matter.</p>
                <PillButtonUI tone="black" disabled={disabled || busy || !team} onClick={() => void prepare()}>Confirm and prepare privately</PillButtonUI>
            </div> : <div className="space-y-2">
                <p className="text-muted-foreground">Saving shares the quoted rule, excerpts and proposed wording with readers of this Matter.</p>
                <p>Prepare privately to review the full report now or reopen it from this draft later.</p>
                <div className="flex flex-wrap gap-2">
                    <PillButtonUI tone="white" disabled={disabled || busy} onClick={() => void prepare()}>Prepare private report</PillButtonUI>
                    <PillButtonUI tone="black" disabled={disabled || busy} onClick={save}>Save draft review report</PillButtonUI>
                </div>
            </div>}
        </div>}
        {!playbooks && <NoticeRuns key={runId ?? "recent"} projectId={projectId} productId={version.work_product_id}
            versionId={version.id} selected={runId} onSelect={setRunId} disabled={disabled || busy} onOpenReport={onOpenReport} />}
    </section></GlassCardUI>;
}
