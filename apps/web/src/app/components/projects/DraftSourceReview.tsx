"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { WorkProductSource, WorkProductSourceReview } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { NorthWritApiError, readDraftSourceReview, recordDraftSourceReplacement } from "@/app/lib/northwritApi";
import { notifyError } from "@/app/lib/userFacingError";

type DraftRevision = { projectId: string; productId: string; versionId: string };

function sourceKey(source: WorkProductSource) {
    return `${source.document_id}:${source.version_id}:${source.content_sha256}`;
}

function sourceLabel(source: WorkProductSource) {
    return [source.filename, source.version_number === null ? source.version_id : `v${source.version_number}`, source.locator]
        .filter(Boolean).join(" · ");
}

export function DraftSourceReview(revision: DraftRevision) {
    const [open, setOpen] = useState(false);
    return <GlassCardUI><section aria-label="Source replacements" className="space-y-3 p-5">
        <PillButtonUI tone="white" aria-expanded={open} onClick={() => setOpen(value => !value)}>
            {open ? "Hide source replacements" : "Review source replacements"}
        </PillButtonUI>
        {open && <SourceReviewContent {...revision} />}
    </section></GlassCardUI>;
}

function SourceReviewContent({ projectId, productId, versionId }: DraftRevision) {
    const [review, setReview] = useState<WorkProductSourceReview | "unavailable">();
    const [attempt, setAttempt] = useState(0);
    const [prior, setPrior] = useState("");
    const [replacement, setReplacement] = useState("");
    const [rationale, setRationale] = useState("");
    const [saving, setSaving] = useState(false);
    const request = useRef<AbortController | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        void readDraftSourceReview(projectId, productId, versionId, controller.signal).then(value => {
            if (!controller.signal.aborted) setReview(value);
        }).catch(error => {
            if (!controller.signal.aborted) {
                setReview("unavailable");
                notifyError(error, { action: "load source replacements", operation: "work_products.read" });
            }
        });
        return () => { controller.abort(); request.current?.abort(); };
    }, [projectId, productId, versionId, attempt]);

    if (!review) return <p role="status">Loading source replacements…</p>;
    if (review === "unavailable") return <div className="space-y-2">
        <p role="status">The source review is unavailable.</p>
        <PillButtonUI tone="white" onClick={() => { setReview(undefined); setAttempt(value => value + 1); }}>Reload source review</PillButtonUI>
    </div>;

    const existing = new Set(review.replacements.map(link => link.previous_index));
    const before = new Set(review.previous_sources.map(sourceKey));
    const after = new Set(review.replacement_sources.map(sourceKey));
    const removed = review.previous_sources.flatMap((source, index) => !after.has(sourceKey(source)) && !existing.has(index) ? [{ source, index }] : []);
    const added = review.replacement_sources.flatMap((source, index) => !before.has(sourceKey(source)) ? [{ source, index }] : []);

    async function record(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (request.current || !prior || !replacement || !rationale.trim()) return;
        const controller = new AbortController();
        request.current = controller;
        setSaving(true);
        try {
            const next = await recordDraftSourceReplacement(projectId, productId, versionId, {
                previous_index: Number(prior), replacement_index: Number(replacement), rationale,
            }, controller.signal);
            if (!controller.signal.aborted) {
                setReview(next);
                setPrior("");
                setReplacement("");
                setRationale("");
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                if (error instanceof NorthWritApiError && [403, 404, 409].includes(error.status)) setReview("unavailable");
                notifyError(error, { action: "record the source replacement", operation: "work_products.save" });
            }
        } finally {
            request.current = null;
            if (!controller.signal.aborted) setSaving(false);
        }
    }

    return <>
        <h3 className="font-medium">Changes from revision {review.previous_revision}</h3>
        {review.replacements.length ? <ul className="space-y-3">{review.replacements.map(link => (
            <li key={link.previous_index} className="space-y-1 break-words border-l border-border pl-3 text-sm">
                <p>Replaced <strong>{sourceLabel(review.previous_sources[link.previous_index])}</strong> with <strong>{sourceLabel(review.replacement_sources[link.replacement_index])}</strong></p>
                <p className="whitespace-pre-wrap">{link.rationale}</p>
            </li>
        ))}</ul> : <p className="text-sm text-muted-foreground">No source replacements recorded for this revision.</p>}
        {review.can_record && Boolean(removed.length && added.length) && <form className="space-y-3" onSubmit={record}>
            <div>
                <FieldLabel htmlFor="draft-source-prior">Previous source</FieldLabel>
                <select id="draft-source-prior" required disabled={saving} className={FORM_CONTROL_GLASS_CLASS} value={prior} onChange={event => setPrior(event.target.value)}>
                    <option value="">Choose a source from the preceding revision</option>
                    {removed.map(({ source, index }) => <option key={index} value={index}>{sourceLabel(source)}</option>)}
                </select>
            </div>
            <div>
                <FieldLabel htmlFor="draft-source-replacement">Replacement source</FieldLabel>
                <select id="draft-source-replacement" required disabled={saving} className={FORM_CONTROL_GLASS_CLASS} value={replacement} onChange={event => setReplacement(event.target.value)}>
                    <option value="">Choose a source added in this revision</option>
                    {added.map(({ source, index }) => <option key={index} value={index}>{sourceLabel(source)}</option>)}
                </select>
            </div>
            <div>
                <FieldLabel htmlFor="draft-source-reason">Why does the new source supersede the earlier one?</FieldLabel>
                <textarea id="draft-source-reason" required maxLength={1000} disabled={saving} className={FORM_CONTROL_GLASS_CLASS} value={rationale} onChange={event => setRationale(event.target.value)} />
            </div>
            <PillButtonUI type="submit" tone="white" disabled={saving || !prior || !replacement || !rationale.trim()}>
                {saving ? "Recording…" : "Record source replacement"}
            </PillButtonUI>
        </form>}
    </>;
}
