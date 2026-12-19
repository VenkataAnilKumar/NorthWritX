"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ResearchRun, ResearchRunDecision, ResearchRunEvent, ResearchRunStatus, ResearchRunSummary } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { decideResearchRun, listResearchRuns, readResearchRun } from "@/app/lib/northwritApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ResearchFilingPanel } from "./ResearchFilingPanel";
import { PassageCard, researchPath } from "./ResearchPassageLink";

const statuses: Record<ResearchRunStatus, string> = {
    queued: "Queued", running: "Checking sources", review: "Ready for review", partial: "Check incomplete",
    failed: "Check failed", cancelled: "Stopped", completed: "Memo saved",
};

const events: Record<ResearchRunEvent["event"], string> = {
    started: "Draft submitted", checking: "Checking source versions", rescheduled: "Worker retry scheduled",
    checked: "Source versions and dates confirmed", worker_failed: "Worker could not complete the check",
    source_changed: "The original sources are unavailable or have changed", access_changed: "Editor access changed",
    revised: "Finding revised", expired: "Review expired", retried: "New check requested",
    cancelled: "Run stopped", approved: "Approved and saved to this Matter",
};

export function ResearchRunHistory({ projectId }: { projectId: string }) {
    const [runs, setRuns] = useState<ResearchRunSummary[] | null>();
    const [reload, setReload] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        void listResearchRuns(projectId, controller.signal).then(items => {
            if (!controller.signal.aborted) setRuns(items);
        }).catch(() => {
            if (!controller.signal.aborted) setRuns(null);
        });
        return () => controller.abort();
    }, [projectId, reload]);

    return <section aria-label="Recent source checks" className="space-y-2">
        <h2 className="font-medium">Your recent source checks</h2>
        {runs === undefined ? <p role="status">Loading checks…</p>
            : runs === null ? <PillButtonUI tone="white" onClick={() => setReload(value => value + 1)}>Retry loading checks</PillButtonUI>
            : !runs.length ? <p className="text-sm text-muted-foreground">Start a check from a draft memo to review it here.</p>
            : <ul className="space-y-2">{runs.map(run => <li key={run.id} className="flex flex-wrap items-baseline justify-between gap-2">
                <Link className="min-w-0 break-words underline underline-offset-4" href={{ pathname: researchPath(projectId), query: { run: run.id } }}>
                    {run.question}
                </Link>
                <span className="text-sm text-muted-foreground">{statuses[run.status]} · {new Date(run.created_at).toLocaleString()}</span>
            </li>)}</ul>}
    </section>;
}

export function ResearchRunView({ projectId, id }: { projectId: string; id: string }) {
    const [run, setRun] = useState<ResearchRun | null>();
    const [busy, setBusy] = useState(false);
    const [reload, setReload] = useState(0);
    const pending = useRef<AbortController | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function load() {
            try {
                const result = await readResearchRun(projectId, id, controller.signal);
                if (controller.signal.aborted || pending.current) return;
                setRun(result);
                if (result.status === "queued" || result.status === "running") timer = setTimeout(load, 2000);
            } catch {
                if (!controller.signal.aborted && !pending.current) setRun(null);
            }
        }
        void load();
        return () => {
            controller.abort();
            clearTimeout(timer);
            pending.current?.abort();
        };
    }, [id, projectId, reload]);

    async function decide(input: ResearchRunDecision) {
        if (pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(true);
        try {
            const result = await decideResearchRun(projectId, id, input, controller.signal);
            if (!controller.signal.aborted) {
                setRun(result);
                setReload(value => value + 1);
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                setRun(null);
                notifyError(error, { action: "update the source check", operation: "research.save" });
            }
        } finally {
            pending.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    }

    return <>
        <Link className="text-sm underline underline-offset-4" href={researchPath(projectId)}>Back to research</Link>
        {run === undefined ? <p role="status">Opening source check…</p>
            : run === null ? <div className="space-y-2">
                <p role="alert">The latest run state is unavailable. Reload before trying another decision.</p>
                <PillButtonUI tone="white" onClick={() => setReload(value => value + 1)}>Reload check</PillButtonUI>
            </div>
            : <RunDetails key={run.revision} run={run} projectId={projectId} busy={busy} decide={decide} />}
    </>;
}

function RunDetails({ projectId, run, decide, busy }: {
    projectId: string; run: ResearchRun; busy: boolean; decide: (decision: ResearchRunDecision) => void;
}) {
    const [edit, setEdit] = useState<string>();
    const { input, revision, status, checkpoint, passages } = run;
    const blocked = status === "partial" || status === "failed";
    const retryable = revision < 5;
    return <>
        <GlassCardUI>
            <article className="space-y-3 break-words p-5">
                <p className="text-sm text-muted-foreground">Ontario · As of {input.as_of} · Revision {revision}</p>
                <h2 className="text-lg font-medium">{input.question}</h2>
                <p className="whitespace-pre-wrap">{input.finding}</p>
                <p role="status" className="font-medium">{statuses[status]}</p>
                {status === "review" && <p className="text-sm">
                    Review the finding against the passages below. The check covers source identity and date only.
                    Approval saves this memo for everyone with access to the Matter.
                    {run.review_until && ` Review by ${new Date(run.review_until).toLocaleString()}.`}
                </p>}
                {!passages.length && <p role="alert">The pinned passages are unavailable. Reopen the collection to check a new version.</p>}
                {blocked && <p role="alert">{events[run.events[run.events.length - 1].event]}.
                    {retryable ? " Retry when the issue is resolved." : " Check limit reached. Start a new run."}</p>}
                {run.memo_id && <Link className="underline underline-offset-4"
                    href={{ pathname: researchPath(projectId), query: { memo: run.memo_id } }}>Open saved memo</Link>}
                <details className="text-sm">
                    <summary className="cursor-pointer">Run history</summary>
                    <ol className="mt-2 space-y-1">{run.events.map((event, index) =>
                        <li key={index}>{new Date(event.at).toLocaleString()} · Revision {event.revision} · {events[event.event]}
                            {event.attempt && ` · Attempt ${event.attempt}`}</li>)}</ol>
                </details>
            </article>
        </GlassCardUI>
        {run.test_filing_enabled && run.status === "completed" && <ResearchFilingPanel projectId={projectId} id={run.id} />}
        {passages.map(passage => <PassageCard key={passage.section_id} passage={passage} />)}
        {edit !== undefined && <div>
            <FieldLabel htmlFor="revised-finding">Revised finding</FieldLabel>
            <textarea id="revised-finding" className={`${FORM_CONTROL_GLASS_CLASS} py-2`} rows={5} disabled={busy}
                maxLength={20000} value={edit} onChange={event => setEdit(event.target.value)} />
        </div>}
        <div className="flex flex-wrap gap-2">
            {status === "review" && checkpoint && passages.length > 0 && (edit === undefined ? <>
                <PillButtonUI tone="white" disabled={busy} onClick={() => decide({ action: "approve", revision, checkpoint })}>
                    Approve and save memo
                </PillButtonUI>
                {retryable && <PillButtonUI tone="white" disabled={busy} onClick={() => setEdit(input.finding)}>Revise finding</PillButtonUI>}
            </> : <>
                <PillButtonUI tone="white" disabled={busy || !edit.trim() || edit.trim() === input.finding}
                    onClick={() => decide({ action: "revise", revision, checkpoint, finding: edit })}>Check revision</PillButtonUI>
                <PillButtonUI tone="white" disabled={busy} onClick={() => setEdit(undefined)}>Discard changes</PillButtonUI>
            </>)}
            {blocked && retryable && <PillButtonUI tone="white" disabled={busy}
                onClick={() => decide({ action: "retry", revision })}>Retry check</PillButtonUI>}
            {status !== "completed" && status !== "cancelled" && edit === undefined &&
                <PillButtonUI tone="white" disabled={busy} onClick={() => decide({ action: "cancel", revision })}>Stop run</PillButtonUI>}
        </div>
    </>;
}
