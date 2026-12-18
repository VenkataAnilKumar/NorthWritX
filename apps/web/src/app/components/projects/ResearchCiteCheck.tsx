"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ResearchAssessmentPage, ResearchAssessmentState, ResearchMemo, ResearchPassage } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { listResearchAssessments, NorthWritApiError, saveResearchAssessment } from "@/app/lib/northwritApi";
import { notifyError } from "@/app/lib/userFacingError";
import { PassageLink } from "./ResearchPassageLink";

const labels = {
    unverified: "Unverified",
    verified: "Verified",
    contradicted: "Contradicted",
    unavailable: "Unavailable",
};

function sectionLabel(passage: ResearchPassage) {
    return passage.source_type === "ontario_statute" ? passage.provenance.section_label : passage.section_id;
}

export function ResearchCiteCheck({ projectId, memo, canSave, revalidate }: {
    projectId: string; memo: ResearchMemo; canSave: boolean; revalidate: (denied: boolean) => void;
}) {
    const [claim, setClaim] = useState("");
    const [rationale, setRationale] = useState("");
    const [state, setState] = useState<ResearchAssessmentState>("unverified");
    const [selectedSections, setSelectedSections] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const requestId = useRef<string | null>(null);
    const pending = useRef<AbortController | null>(null);
    const passages = [memo.passage, ...(memo.passage.supporting_passages ?? [])]
        .filter(passage => !memo.unavailable_sections?.includes(passage.section_id));
    const claimMatches = Boolean(claim.trim()) && memo.finding.includes(claim.trim());
    const canSubmit = claimMatches && Boolean(rationale.trim()) && (state === "unverified" || selectedSections.length > 0);

    useEffect(() => () => pending.current?.abort(), []);

    function changeDraft() {
        requestId.current = null;
        setSaved(false);
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canSubmit || pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        requestId.current ??= crypto.randomUUID();
        setSaving(true);
        try {
            const evidence = passages.filter(passage => selectedSections.includes(passage.section_id))
                .map(({ source_id, version_id, section_id, content_sha256 }) =>
                    ({ source_id, version_id, section_id, content_sha256 }));
            await saveResearchAssessment(projectId, memo.id, { id: requestId.current, claim, state, rationale, evidence }, controller.signal);
            if (!controller.signal.aborted) {
                requestId.current = null;
                setClaim("");
                setRationale("");
                setState("unverified");
                setSelectedSections([]);
                setSaved(true);
                setRefresh(value => value + 1);
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                notifyError(error, { action: "save the assessment", operation: "research.save" });
                if (error instanceof NorthWritApiError && [401, 403, 404, 409].includes(error.status))
                    revalidate(error.status !== 409);
            }
        } finally {
            pending.current = null;
            if (!controller.signal.aborted) setSaving(false);
        }
    }

    return (
        <GlassCardUI>
            <section aria-label="CiteCheck" className="space-y-4 p-5">
                <h3 className="font-medium">CiteCheck</h3>
                {canSave && <form onSubmit={save} className="space-y-4">
                    <div>
                        <FieldLabel htmlFor="citecheck-claim">Claim from the finding</FieldLabel>
                        <textarea id="citecheck-claim" value={claim} required maxLength={2000} rows={2}
                            className={FORM_CONTROL_GLASS_CLASS} aria-describedby="citecheck-claim-help" disabled={saving}
                            onChange={event => { changeDraft(); setClaim(event.target.value); }} />
                        <p id="citecheck-claim-help" className="mt-1 text-sm text-muted-foreground">
                            Copy the exact claim you want to assess from the saved finding.
                        </p>
                    </div>
                    <fieldset disabled={saving} className="space-y-2">
                        <legend className="text-sm font-medium">Cited passages</legend>
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                            {passages.map(passage => (
                                <label key={passage.section_id} className="flex items-center gap-2 text-sm">
                                    <input type="checkbox" className={TABLE_CHECKBOX_CLASS} checked={selectedSections.includes(passage.section_id)}
                                        onChange={event => {
                                            changeDraft();
                                            const checked = event.target.checked;
                                            setSelectedSections(current => checked
                                                ? [...current, passage.section_id]
                                                : current.filter(id => id !== passage.section_id));
                                        }} />
                                    {sectionLabel(passage)}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                    <div>
                        <FieldLabel htmlFor="citecheck-state">Assessment</FieldLabel>
                        <select id="citecheck-state" value={state} className={FORM_CONTROL_GLASS_CLASS} disabled={saving}
                            onChange={event => { changeDraft(); setState(event.target.value as ResearchAssessmentState); }}>
                            <option value="unverified">Unverified</option>
                            <option value="verified">Verified</option>
                            <option value="contradicted">Contradicted</option>
                        </select>
                        {state !== "unverified" && !selectedSections.length &&
                            <p className="mt-1 text-sm text-muted-foreground">Select at least one cited passage.</p>}
                    </div>
                    <div>
                        <FieldLabel htmlFor="citecheck-rationale">Rationale</FieldLabel>
                        <textarea id="citecheck-rationale" value={rationale} required maxLength={4000} rows={3}
                            className={FORM_CONTROL_GLASS_CLASS} disabled={saving}
                            onChange={event => { changeDraft(); setRationale(event.target.value); }} />
                    </div>
                    <PillButtonUI type="submit" tone="white" disabled={saving || !canSubmit}>
                        {saving ? "Saving…" : "Save assessment"}
                    </PillButtonUI>
                    {saved && <p role="status">Assessment saved.</p>}
                </form>}
                <AssessmentHistory key={refresh} projectId={projectId} memoId={memo.id} passages={passages} />
            </section>
        </GlassCardUI>
    );
}

function AssessmentHistory({ projectId, memoId, passages }: {
    projectId: string; memoId: string; passages: ResearchPassage[];
}) {
    const [cursors, setCursors] = useState<(string | null)[]>([null]);
    const before = cursors[cursors.length - 1];
    return (
        <AssessmentPage key={before ?? "first"} projectId={projectId} memoId={memoId} passages={passages} before={before}
            newer={cursors.length > 1 ? () => setCursors(current => current.slice(0, -1)) : undefined}
            older={cursor => setCursors(current => [...current, cursor])} />
    );
}

function AssessmentPage({ projectId, memoId, passages, before, newer, older }: {
    projectId: string; memoId: string; passages: ResearchPassage[]; before: string | null;
    newer?: () => void; older: (cursor: string) => void;
}) {
    const [page, setPage] = useState<ResearchAssessmentPage | "failed">();
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        void listResearchAssessments(projectId, memoId, controller.signal, before).then(data => {
            if (!controller.signal.aborted) setPage(data);
        }).catch(error => {
            if (!controller.signal.aborted) {
                setPage("failed");
                notifyError(error, { action: "load claim assessments", operation: "research.read" });
            }
        });
        return () => controller.abort();
    }, [projectId, memoId, before, attempt]);

    const nextCursor = page && page !== "failed" ? page.next_cursor : null;

    return (
        <div className="space-y-3">
            <h4 className="text-sm font-medium">Assessment history</h4>
            {!page ? <p role="status">Loading assessments…</p>
                : page === "failed" ? <PillButtonUI tone="white" onClick={() => { setPage(undefined); setAttempt(value => value + 1); }}>
                    Retry loading assessments
                </PillButtonUI>
                : page.items.length ? <ul className="space-y-3">{page.items.map(item => (
                    <li key={item.id} className="space-y-1 border-l border-border pl-3 text-sm">
                        <p className="font-medium">{labels[item.state]}</p>
                        {item.state === "unavailable"
                            ? <p>Evidence cannot be inspected. Historical assessment was {labels[item.historical_state]}.</p>
                            : <>
                                <p className="whitespace-pre-wrap break-words">{item.claim}</p>
                                {item.claim_context && item.claim_context !== item.claim && <blockquote className="text-muted-foreground">
                                    <span className="font-medium">Finding context</span>
                                    <p className="whitespace-pre-wrap break-words">{item.claim_context}</p>
                                </blockquote>}
                                <p className="whitespace-pre-wrap break-words text-muted-foreground">{item.rationale}</p>
                                <ul className="flex flex-wrap gap-3">{item.evidence.map(ref => {
                                    const passage = passages.find(candidate => candidate.version_id === ref.version_id &&
                                        candidate.section_id === ref.section_id && candidate.content_sha256 === ref.content_sha256);
                                    return passage && <li key={ref.section_id}>
                                        <PassageLink projectId={projectId} passage={passage} memoId={memoId} />
                                    </li>;
                                })}</ul>
                            </>}
                        <time className="text-muted-foreground" dateTime={item.created_at}>{item.created_at.slice(0, 10)}</time>
                    </li>
                ))}</ul> : <p className="text-sm text-muted-foreground">No claim assessments yet.</p>}
            {newer && <PillButtonUI tone="white" onClick={newer}>Newer assessments</PillButtonUI>}
            {nextCursor && <PillButtonUI tone="white" onClick={() => older(nextCursor)}>Older assessments</PillButtonUI>}
        </div>
    );
}
