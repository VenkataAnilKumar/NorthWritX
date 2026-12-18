"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ResearchAssessmentState, WorkProductClaimReview, WorkProductVersion } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { getDocumentFileUrl, NorthWritApiError, readDraftClaimReview, recordDraftClaimAssessment } from "@/app/lib/northwritApi";
import { notifyError } from "@/app/lib/userFacingError";

const labels = { verified: "Verified", unverified: "Unverified", contradicted: "Contradicted" };
const continuity = {
    current: "Current revision",
    historical: "Historical revision. Review the current draft separately.",
    superseded: "Source superseded on a later revision. Review the replacement evidence.",
};
type Props = { projectId: string; version: WorkProductVersion; sourceIndices?: number[] };

export function DraftClaimReview(props: Props) {
    const [open, setOpen] = useState(false);
    return <GlassCardUI><section aria-label="Contract CiteCheck" className="space-y-4 p-5">
        <PillButtonUI tone="white" aria-expanded={open} onClick={() => setOpen(value => !value)}>
            {open ? "Hide contract CiteCheck" : "Review contract claims"}
        </PillButtonUI>
        {open && <ClaimReviewContent {...props} />}
    </section></GlassCardUI>;
}

function ClaimReviewContent({ projectId, version, sourceIndices }: Props) {
    const { work_product_id: productId, id: versionId } = version;
    const [page, setPage] = useState<WorkProductClaimReview | "unavailable">();
    const [cursors, setCursors] = useState<(string | null)[]>([null]);
    const cursor = cursors[cursors.length - 1];
    const [attempt, setAttempt] = useState(0);
    const [claim, setClaim] = useState("");
    const [rationale, setRationale] = useState("");
    const [state, setState] = useState<ResearchAssessmentState>("unverified");
    const [source, setSource] = useState("");
    const [excerpt, setExcerpt] = useState("");
    const [missingSource, setMissingSource] = useState("");
    const [saving, setSaving] = useState(false);
    const request = useRef<AbortController | null>(null);
    const requestId = useRef<string | null>(null);
    const missing = source === "missing";
    const selected = !source || missing ? undefined : version.sources[Number(source)];
    const invalidEvidence = selected ? !excerpt.trim() : state !== "unverified" || (missing && !missingSource.trim());

    useEffect(() => {
        const controller = new AbortController();
        void readDraftClaimReview(projectId, productId, versionId, cursor, controller.signal).then(result => {
            if (!controller.signal.aborted) setPage(result);
        }).catch(error => {
            if (!controller.signal.aborted) {
                setPage("unavailable");
                notifyError(error, { action: "load contract claim assessments", operation: "work_products.read" });
            }
        });
        return () => controller.abort();
    }, [projectId, productId, versionId, cursor, attempt]);
    useEffect(() => () => request.current?.abort(), []);

    async function record(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (request.current || !claim.trim() || !rationale.trim() || invalidEvidence) return;
        const controller = new AbortController();
        request.current = controller;
        requestId.current ??= crypto.randomUUID();
        setSaving(true);
        try {
            const next = await recordDraftClaimAssessment(projectId, productId, versionId, {
                id: requestId.current, claim, state, rationale,
                evidence: selected ? { source_index: sourceIndices?.[Number(source)] ?? Number(source), excerpt } : null,
                ...(missing && { missing_source: missingSource }),
            }, controller.signal);
            if (!controller.signal.aborted) {
                requestId.current = null;
                setClaim("");
                setRationale("");
                setSource("");
                setExcerpt("");
                setMissingSource("");
                setState("unverified");
                setCursors([null]);
                setPage(next);
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                if (error instanceof NorthWritApiError && [403, 404, 409].includes(error.status)) {
                    setPage(undefined);
                    setAttempt(value => value + 1);
                }
                notifyError(error, { action: "save the contract claim assessment", operation: "work_products.save" });
            }
        } finally {
            request.current = null;
            if (!controller.signal.aborted) setSaving(false);
        }
    }

    if (!page) return <p role="status">Loading claim assessments…</p>;
    if (page === "unavailable") return <div className="space-y-2">
        <p role="status">Claim assessments are unavailable.</p>
        <PillButtonUI tone="white" onClick={() => { setPage(undefined); setAttempt(value => value + 1); }}>Retry claim review</PillButtonUI>
    </div>;
    const next = page.next_cursor;
    return <>
        {page.can_record && !cursor && <form className="space-y-3" onSubmit={record} onChange={() => { requestId.current = null; }}>
            <div>
                <FieldLabel htmlFor="contract-claim">Claim from the saved draft</FieldLabel>
                <textarea id="contract-claim" required maxLength={2000} rows={2} value={claim} disabled={saving}
                    className={FORM_CONTROL_GLASS_CLASS} onChange={event => setClaim(event.target.value)} />
            </div>
            <div>
                <FieldLabel htmlFor="contract-claim-source">Pinned source</FieldLabel>
                <select id="contract-claim-source" disabled={saving} value={source} className={FORM_CONTROL_GLASS_CLASS}
                    onChange={event => {
                        const value = event.target.value;
                        setSource(value);
                        setExcerpt("");
                        setMissingSource("");
                        if (!value || value === "missing") setState("unverified");
                    }}>
                    <option value="">No source selected</option>
                    <option value="missing">Referenced source is missing</option>
                    {version.sources.map((item, index) => <option key={index} value={index}>
                        {item.filename} · {item.version_number === null ? item.version_id : `v${item.version_number}`}{item.locator ? ` · ${item.locator}` : ""}
                    </option>)}
                </select>
            </div>
            {missing && <div>
                <FieldLabel htmlFor="contract-claim-missing-source">Missing source name</FieldLabel>
                <input id="contract-claim-missing-source" required maxLength={200} value={missingSource} disabled={saving}
                    className={FORM_CONTROL_GLASS_CLASS} onChange={event => setMissingSource(event.target.value)} />
            </div>}
            {selected && <div className="space-y-2">
                <a className="text-sm underline underline-offset-4" href={getDocumentFileUrl(selected.document_id, selected.version_id)} target="_blank" rel="noreferrer">
                    Open pinned document
                </a>
                <FieldLabel htmlFor="contract-claim-excerpt">Exact passage from the source</FieldLabel>
                <textarea id="contract-claim-excerpt" required maxLength={4000} rows={3} value={excerpt} disabled={saving}
                    className={FORM_CONTROL_GLASS_CLASS} onChange={event => setExcerpt(event.target.value)} />
            </div>}
            {missing ? <p className="text-sm text-muted-foreground">Evidence will be recorded as unavailable.</p> : <div>
                <FieldLabel htmlFor="contract-claim-state">Claim assessment</FieldLabel>
                <select id="contract-claim-state" disabled={saving} value={state} className={FORM_CONTROL_GLASS_CLASS}
                    onChange={event => setState(event.target.value as ResearchAssessmentState)}>
                    <option value="unverified">Unverified</option>
                    <option value="verified" disabled={!selected}>Verified</option>
                    <option value="contradicted" disabled={!selected}>Contradicted</option>
                </select>
            </div>}
            <div>
                <FieldLabel htmlFor="contract-claim-rationale">Assessment rationale</FieldLabel>
                <textarea id="contract-claim-rationale" required maxLength={4000} rows={3} value={rationale} disabled={saving}
                    className={FORM_CONTROL_GLASS_CLASS} onChange={event => setRationale(event.target.value)} />
            </div>
            <PillButtonUI type="submit" tone="white" disabled={saving || !claim.trim() || !rationale.trim() || invalidEvidence}>
                {saving ? "Saving…" : "Save contract assessment"}
            </PillButtonUI>
        </form>}
        {page.items.length ? <ul className="space-y-3">{page.items.map(item => {
            if (item.evidence_status === "unavailable") return <li key={item.id} className="space-y-1 break-words text-sm">
                {item.missing_source ? <>
                    <p className="font-medium">Evidence unavailable · {item.missing_source}</p>
                    <p className="whitespace-pre-wrap">{item.claim}</p>
                    {item.claim_context !== item.claim && <p className="whitespace-pre-wrap text-muted-foreground">{item.claim_context}</p>}
                    <p className="whitespace-pre-wrap">{item.rationale}</p>
                </> : <p>Evidence unavailable. Historical assessment was {labels[item.state]}.</p>}
            </li>;
            const sourcePosition = item.source_index === null ? -1
                : sourceIndices ? sourceIndices.indexOf(item.source_index) : item.source_index;
            const evidence = version.sources[sourcePosition];
            return <li key={item.id} className="space-y-1 break-words border-l border-border pl-3 text-sm">
                <p className="font-medium">{labels[item.state]} · {continuity[item.evidence_status]}</p>
                <p className="whitespace-pre-wrap">{item.claim}</p>
                {item.claim_context !== item.claim && <p className="whitespace-pre-wrap text-muted-foreground">{item.claim_context}</p>}
                <p className="whitespace-pre-wrap">{item.rationale}</p>
                {item.excerpt && <blockquote className="whitespace-pre-wrap border-l border-border pl-3">{item.excerpt}</blockquote>}
                {evidence && <p className="text-muted-foreground" title={evidence.content_sha256}>
                    {evidence.filename} · {evidence.version_number === null ? evidence.version_id : `v${evidence.version_number}`}
                    {evidence.locator ? ` · ${evidence.locator}` : ""}
                </p>}
            </li>;
        })}</ul> : <p className="text-sm text-muted-foreground">No claim assessments for this revision.</p>}
        {Boolean(cursor) && <PillButtonUI tone="white" onClick={() => { setPage(undefined); setCursors(value => value.slice(0, -1)); }}>
            Newer assessments
        </PillButtonUI>}
        {next && <PillButtonUI tone="white" onClick={() => { setPage(undefined); setCursors(value => [...value, next]); }}>
            Older assessments
        </PillButtonUI>}
    </>;
}
