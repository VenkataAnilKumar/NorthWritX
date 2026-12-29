"use client";

import Link from "next/link";
import { NoticeEvidence } from "../agents/NoticeComparison";
import { criticNames, draftingNames } from "../agents/NoticeTeam";
import { useEffect, useRef, useState } from "react";
import type { NoticeRun, NoticeRunDecision, NoticeRunSummary } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { getDocumentFileUrl, noticeRunApi } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";

const labels = {
    queued: "Waiting to prepare", running: "Checking evidence", review: "Awaiting your review",
    partial: "Preparation interrupted", failed: "Preparation failed", completed: "Draft saved", cancelled: "Stopped",
};
const historyLabels = {
    critique_passed: "Draft checked against pinned evidence",
    unsupported_claim: "Report withheld because a claim or citation conflicts with the selected evidence.",
    missing_schedule: "Report withheld because you identified a missing schedule.",
    delegated: "Contract review delegated by Assistant", confirmed: "Inputs confirmed", checking: "Checking evidence", rescheduled: "Worker retry scheduled",
    worker_failed: "Worker failed", scope_changed: "Evidence changed", prepared: "Private report prepared",
    expired: "Review expired", cancelled: "Stopped", retried: "Preparation requested again", agent_withdrawn: "Stopped because an administrator withdrew part of this review",
    version_suspended: "Stopped because you suspended this version", release_withdrawn: "Stopped because an administrator withdrew this setup", saved: "Shared with Matter",
};

type Props = {
    projectId: string;
    productId: string;
    versionId: string;
    selected: string | null;
    onSelect: (id: string | null) => void;
    disabled: boolean;
    onOpenReport: (id: string) => void;
    workspace?: boolean;
};

export function NoticeRuns({ projectId, productId, versionId, selected, onSelect, disabled, onOpenReport, workspace }: Props) {
    const [recent, setRecent] = useState<NoticeRunSummary[]>([]);
    const [run, setRun] = useState<NoticeRun | null>(null);
    const [error, setError] = useState("");
    const [refresh, setRefresh] = useState(0);
    const [saving, setSaving] = useState(false);
    const active = useRef<AbortController | null>(null);
    const locked = useRef(false);

    useEffect(() => {
        const client = noticeRunApi(projectId, productId, versionId);
        const controller = new AbortController();
        const { signal } = controller;
        active.current = controller;
        let timer: ReturnType<typeof setTimeout>;
        async function load() {
            if (signal.aborted) return;
            try {
                if (!selected) {
                    const list = await client.list(signal);
                    if (!signal.aborted) setRecent(list);
                    return;
                }
                const next = await client.read(selected, signal);
                if (signal.aborted) return;
                setRun(next);
                if (next.status === "queued" || next.status === "running") timer = setTimeout(load, 1500);
                else if (next.status === "review" && !next.expired && next.current_scope) {
                    const remaining = Date.parse(next.review_until!) - Date.now();
                    timer = setTimeout(load, Math.min(60000, Math.max(5000, remaining)));
                }
            } catch (cause) {
                if (signal.aborted) return;
                setRun(null);
                setError(userFacingApiError(cause, "Could not load your private reports."));
            }
        }
        void load();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [projectId, productId, versionId, selected, refresh]);

    function reload() {
        setError("");
        setRefresh(value => value + 1);
    }

    async function decide(input: NoticeRunDecision) {
        if (!run || disabled || locked.current) return;
        locked.current = true;
        active.current?.abort();
        setSaving(true);
        try {
            const result = await noticeRunApi(projectId, productId, versionId).decide(run.id, input);
            setRun(result);
            if (result.status === "queued") reload();
        } catch (cause) {
            setRun(null);
            setError(userFacingApiError(cause, "Could not confirm the decision. Reload to check the result."));
        } finally {
            locked.current = false;
            setSaving(false);
        }
    }

    if (!selected && !recent.length && !error) return null;
    const blocked = disabled || saving;
    const limit = run?.handoff?.max_passes ?? 5;
    const withdrawn = !!run?.withdrawn?.length && !["completed", "cancelled"].includes(run.status);
    const released = !!run?.release_withdrawn && !["completed", "cancelled"].includes(run.status);
    const suspended = !!run?.suspended && !["completed", "cancelled"].includes(run.status);
    const last = run?.events.at(-1)?.event;
    const rejection = last === "unsupported_claim" || last === "missing_schedule" ? historyLabels[last] : null;
    return <section aria-label="Contract review runs" className="min-w-0 space-y-3 text-sm">
        <h4 className="font-medium">Your private reviews for this revision</h4>
        {error && <p role="alert">{error}</p>}
        {!selected && recent.map(item => <div key={item.id} className="flex flex-wrap items-center gap-2">
            <PillButtonUI tone="white" disabled={blocked} onClick={() => onSelect(item.id)}
                aria-label={`Reopen review from ${new Date(item.created_at).toLocaleString()}`}>Reopen review</PillButtonUI>
            <span className="text-muted-foreground">{new Date(item.created_at).toLocaleString()} · {labels[item.status]}</span>
        </div>)}
        {selected && !run && !error && <p role="status">Loading review…</p>}
        {run && <>
            <p role="status">{run.expired ? "Review expired" : labels[run.status]} · Attempt {run.revision} of {limit}</p>
            {!workspace && <Link className="underline underline-offset-4" href={{
                pathname: `/projects/${encodeURIComponent(projectId)}/agents`,
                query: { notice: run.id, product: productId, version: versionId },
            }}>Open review in Agents</Link>}
            {run.handoff && <details>
                <summary className="cursor-pointer font-medium focus-visible:ring-2 focus-visible:ring-ring">Assistant handoff</summary>
                <ol className="mt-2 space-y-1 [overflow-wrap:anywhere]">
                    <li>Master Agent · {run.handoff.coordinator} · Notice ceiling check</li>
                    <li>Evidence Review · {run.handoff.evidence} · Verified both pinned excerpts</li>
                    <li>Contract Review · {run.handoff.review} · Compared the operative term with the playbook</li>
                    <li>{draftingNames[run.handoff.drafting]} · {run.handoff.drafting} · Assigned {run.handoff.skill}</li>
                    {run.handoff.comparison && <li>Notice period change · {run.handoff.comparison}</li>}
                    {run.handoff.critic && <li>{criticNames[run.handoff.critic]} · {run.handoff.critic}</li>}
                </ol>
            </details>}
            {rejection && <p role="alert">{rejection} Check the inputs and start a new review.</p>}
            {run.handoff?.critic && run.status === "review" && run.current_scope && !run.expired && !withdrawn && !suspended && !released &&
                <p>{criticNames[run.handoff.critic]} checked this draft against the selected evidence. Your decision is still required.</p>}
            {withdrawn && <p role="alert">An administrator has withdrawn part of this review. The report is withheld and cannot be shared.</p>}
            {released && <p role="alert">An administrator withdrew the shared setup that started this review. The report is withheld and cannot be shared.</p>}
            {suspended && <p role="alert">You suspended the version that started this review. The report is withheld until you resume it in <Link className="underline underline-offset-4" href="/agents?view=builder&section=versions">Agent Builder</Link>.</p>}
            {!run.current_scope && <p>The draft, evidence or access changed. Restore the original inputs or start a new review.</p>}
            {run.status === "review" && run.current_scope && !run.expired && run.report && run.finding && run.checkpoint && <>
                <div className="@container">
                    <div className="grid items-start gap-4 @3xl:grid-cols-2">
                        <section aria-label="Selected evidence" className="min-w-0 space-y-3">
                            <NoticeEvidence key={run.id} finding={run.finding} />
                            <div className="flex flex-wrap gap-3">
                                {[run.finding.original, run.finding.amendment].map(({ source }) =>
                                    <a key={source.version_id} className="underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring [overflow-wrap:anywhere]"
                                        target="_blank" rel="noreferrer" href={getDocumentFileUrl(source.document_id, source.version_id)}>
                                        {source.filename} · v{source.version_number ?? "?"}
                                    </a>)}
                            </div>
                        </section>
                        <section aria-label="Private report" className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
                            <h5 className="font-serif text-2xl">Private report</h5>
                            {run.reviewer_instructions && <aside className="space-y-1 rounded-xl bg-app-surface-hover p-3">
                                <h6 className="font-medium">Private reviewer instructions</h6>
                                <p className="whitespace-pre-wrap">{run.reviewer_instructions}</p>
                            </aside>}
                            <div className="whitespace-pre-wrap">{run.report}</div>
                        </section>
                    </div>
                </div>
                <section aria-label="Sharing decision" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-app-surface-hover p-4">
                    <div className="min-w-0 space-y-1">
                        <p className="font-medium">Review by {new Date(run.review_until!).toLocaleString()}</p>
                        <p>Saving shares this draft with Matter readers. Submit it separately for Folio approval.</p>
                    </div>
                    <PillButtonUI tone="black" disabled={blocked} onClick={() => void decide({
                        action: "save", revision: run.revision, checkpoint: run.checkpoint!,
                    })}>Save report to Matter</PillButtonUI>
                </section>
            </>}
            {(run.status === "partial" || run.status === "failed" || run.expired) && run.current_scope && !rejection && !withdrawn && !suspended && !released &&
                (run.revision < limit ? <PillButtonUI tone="white" disabled={blocked}
                    onClick={() => void decide({ action: "retry", revision: run.revision })}>Retry preparation</PillButtonUI>
                    : <p>Start a new review to check these inputs again.</p>)}
            {run.report_id && <PillButtonUI tone="white" disabled={blocked}
                onClick={() => onOpenReport(run.report_id!)}>Open saved report</PillButtonUI>}
            <details>
                <summary className="cursor-pointer font-medium focus-visible:ring-2 focus-visible:ring-ring">Review history</summary>
                <ol className="mt-2 divide-y divide-border">{run.events.map((entry, index) => <li key={index}
                    className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
                    <span>{historyLabels[entry.event]}</span>
                    <span className="text-muted-foreground">Attempt {entry.revision} · <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time></span>
                </li>)}</ol>
            </details>
        </>}
        <div className="flex flex-wrap gap-2">
            {run && !["completed", "cancelled"].includes(run.status) && <PillButtonUI tone="white" disabled={blocked}
                onClick={() => void decide({ action: "cancel", revision: run.revision })}>Stop run</PillButtonUI>}
            {(error || (run && !run.current_scope)) && <PillButtonUI tone="white" disabled={blocked} onClick={reload}>Reload reviews</PillButtonUI>}
            {selected && <PillButtonUI tone="white" disabled={blocked} onClick={() => onSelect(null)}>All reviews</PillButtonUI>}
        </div>
    </section>;
}
