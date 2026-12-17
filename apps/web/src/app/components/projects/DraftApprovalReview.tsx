"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { WorkProductReview, WorkProductReviewAction, WorkProductReviewer, WorkProductVersion } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { ModalTextarea } from "@/app/components/modals/ModalTextarea";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { exportApprovedWorkProduct, matterDraftReview, matterDraftReviewer, NorthWritApiError } from "@/app/lib/northwritApi";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { userFacingApiError } from "@/app/lib/userFacingError";

const stateLabels = { draft: "Draft", in_review: "In review", changes_requested: "Changes requested", approved: "Approved" };
const eventLabels = { submit: "Submitted for review", request_changes: "Changes requested", approve: "Approved",
    invalidated_evidence: "Approval invalidated", invalidated_authority: "Approval invalidated" };

export function DraftApprovalReview({ projectId, version, canAssign, disabled }: {
    projectId: string;
    version: WorkProductVersion;
    canAssign: boolean;
    disabled: boolean;
}) {
    const id = useId();
    const [review, setReview] = useState<WorkProductReview | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [exportStale, setExportStale] = useState(false);
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [requestingChanges, setRequestingChanges] = useState(false);
    const [reason, setReason] = useState("");
    const pending = useRef<{ key: string; requestId: string } | null>(null);
    const actionController = useRef<AbortController | null>(null);
    const productId = version.work_product_id;
    const versionId = version.id;

    useEffect(() => {
        const controller = new AbortController();
        void matterDraftReview(projectId, productId, versionId, controller.signal).then(({ review }) => {
            if (!controller.signal.aborted) setReview(review);
        }).catch(cause => {
            if (!controller.signal.aborted) setError(userFacingApiError(cause, "Review status is unavailable. Reload to try again."));
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [projectId, productId, versionId, reload]);
    useEffect(() => () => actionController.current?.abort(), []);

    function refresh() {
        if (actionController.current) return;
        setError("");
        setExportStale(false);
        setLoading(true);
        setReload(value => value + 1);
    }

    async function record(action: WorkProductReviewAction) {
        if (!review || disabled || loading || actionController.current) return;
        const transition = { action, expected_event_id: review.event_id,
            ...(action === "request_changes" ? { reason: reason.trim() } : {}) };
        const key = JSON.stringify(transition);
        if (pending.current?.key !== key) pending.current = { key, requestId: crypto.randomUUID() };
        const controller = new AbortController();
        actionController.current = controller;
        setError("");
        setSaving(true);
        try {
            const response = await matterDraftReview(projectId, productId, versionId, controller.signal,
                { ...transition, request_id: pending.current.requestId });
            if (controller.signal.aborted) return;
            setReview(response.review);
            setReason("");
            setRequestingChanges(false);
            pending.current = null;
        } catch (cause) {
            if (!controller.signal.aborted) setError(userFacingApiError(cause, "Could not record the review decision. Try again."));
        } finally {
            actionController.current = null;
            if (!controller.signal.aborted) setSaving(false);
        }
    }

    async function exportApproved() {
        if (disabled || loading || exportStale || actionController.current || !review?.can_export || !review.event_id) return;
        const controller = new AbortController();
        actionController.current = controller;
        setError("");
        setExporting(true);
        try {
            const file = await exportApprovedWorkProduct(projectId, productId, versionId, review.event_id, controller.signal);
            if (!controller.signal.aborted) downloadBlob(file.blob, file.filename || `NorthWrit-approved-r${version.revision}.docx`);
        } catch (cause) {
            if (controller.signal.aborted) return;
            if (cause instanceof NorthWritApiError && cause.code === "approval_stale") setExportStale(true);
            setError(userFacingApiError(cause, "Could not export the approved revision. Try again."));
        } finally {
            actionController.current = null;
            if (!controller.signal.aborted) setExporting(false);
        }
    }

    const locked = disabled || loading || saving || exporting;
    return <GlassCardUI><section aria-label="Folio review" className="min-w-0 space-y-4 p-5" aria-busy={loading || saving || exporting}>
        <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-base font-medium">Folio review</h3>
            <PillButtonUI tone="white" size="sm" disabled={loading || saving || exporting} onClick={refresh}>Reload review</PillButtonUI>
        </div>
        {loading && <p role="status" className="text-sm text-muted-foreground">Loading review status…</p>}
        {error && <p role="alert" className="break-words text-sm">{error}</p>}
        {!loading && !error && !review && <p className="text-sm">This revision needs a new notice review before it can be submitted.</p>}
        {review && <>
            <p role="status" className="text-sm font-medium">{stateLabels[review.state]} · Revision {version.revision}</p>
            {!review.is_current && <p className="text-sm text-muted-foreground">Historical review decision. Open the current revision to continue.</p>}
            {!review.evidence_current && <p className="text-sm text-muted-foreground">Refresh the evidence in a new notice report before requesting approval.</p>}
            {review.can_submit && <PillButtonUI tone="black" disabled={locked} onClick={() => void record("submit")}>Submit revision {version.revision} for review</PillButtonUI>}
            {review.can_decide && <>
                <div className="flex flex-wrap gap-2">
                    <PillButtonUI tone="white" disabled={locked} onClick={() => setRequestingChanges(value => !value)} aria-expanded={requestingChanges} aria-controls={`${id}-changes`}>Request changes</PillButtonUI>
                    <PillButtonUI tone="black" disabled={locked || requestingChanges} onClick={() => void record("approve")}>Approve revision {version.revision}</PillButtonUI>
                </div>
                {requestingChanges && <form id={`${id}-changes`} className="space-y-2" onSubmit={event => { event.preventDefault(); if (reason.trim()) void record("request_changes"); }}>
                    <FieldLabel htmlFor={`${id}-reason`}>Changes requested</FieldLabel>
                    <ModalTextarea id={`${id}-reason`} maxLength={2000} required value={reason} readOnly={locked} onChange={event => setReason(event.target.value)} />
                    <PillButtonUI tone="black" type="submit" disabled={locked || !reason.trim()}>Send changes request</PillButtonUI>
                </form>}
            </>}
            {review.state === "changes_requested" && review.is_current && <p className="text-sm text-muted-foreground">Save the corrections as a new revision and submit that revision for review.</p>}
            {review.state === "approved" && review.is_current && review.evidence_current && !review.can_export &&
                <p className="text-sm text-muted-foreground">Approved export requires a current reviewer designation and Matter edit access for the reviewer.</p>}
            {review.can_export && <PillButtonUI
                tone="black" disabled={locked || exportStale} onClick={() => void exportApproved()}>
                {exporting ? "Preparing approved DOCX…" : "Export approved DOCX"}
            </PillButtonUI>}
            {review.events.length > 0 && <ol aria-label="Review history" className="space-y-3">
                {review.events.map(event => <li key={event.id} className="min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]">
                    <p className="font-medium">{eventLabels[event.action]}</p>
                    <p className="text-muted-foreground">{event.actor_label} · <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time></p>
                    {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
                </li>)}
            </ol>}
        </>}
        {canAssign && <ReviewerAssignment projectId={projectId} disabled={locked} onChange={refresh} />}
    </section></GlassCardUI>;
}

function ReviewerAssignment({ projectId, disabled, onChange }: { projectId: string; disabled: boolean; onChange: () => void }) {
    const id = useId();
    const [reviewer, setReviewer] = useState<WorkProductReviewer | null | undefined>();
    const [email, setEmail] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const lock = useRef(false);

    async function update(change?: { email: string } | null) {
        if (disabled || lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            const result = await matterDraftReviewer(projectId, change);
            setReviewer(result.reviewer);
            if (change !== undefined) { setEmail(""); onChange(); }
        } catch (cause) {
            setError(userFacingApiError(cause, "Could not update the Matter reviewer. Try again."));
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (email.trim()) void update({ email: email.trim() });
    }

    return <div className="space-y-3">
        {reviewer === undefined && <PillButtonUI tone="white" disabled={disabled || busy} onClick={() => void update()}>Manage Matter reviewer</PillButtonUI>}
        {busy && <p role="status" className="text-sm text-muted-foreground">Updating reviewer…</p>}
        {error && <p role="alert" className="break-words text-sm">{error}</p>}
        {reviewer !== undefined && <>
            <h4 className="text-sm font-medium">Matter reviewer</h4>
            {reviewer ? <div className="min-w-0 space-y-2 text-sm">
                <p className="font-medium [overflow-wrap:anywhere]">{reviewer.email}</p>
                {!reviewer.active && <p className="text-muted-foreground">The assigned reviewer needs Matter edit access.</p>}
                <PillButtonUI tone="white" disabled={disabled || busy} onClick={() => void update(null)}>Remove reviewer</PillButtonUI>
            </div> : <p className="text-sm text-muted-foreground">No reviewer assigned.</p>}
            <form className="space-y-2" onSubmit={submit}>
                <FieldLabel htmlFor={`${id}-email`}>Matter reviewer email</FieldLabel>
                <p id={`${id}-hint`} className="text-sm text-muted-foreground">Choose a Matter editor or owner with a confirmed account. Decisions require a reviewer other than the revision author.</p>
                <FormTextInput id={`${id}-email`} aria-describedby={`${id}-hint`} type="email" required maxLength={254} value={email} readOnly={disabled || busy} onChange={event => setEmail(event.target.value)} />
                <PillButtonUI tone="black" type="submit" disabled={disabled || busy || !email.trim()}>{reviewer ? "Replace reviewer" : "Assign reviewer"}</PillButtonUI>
            </form>
        </>}
    </div>;
}
