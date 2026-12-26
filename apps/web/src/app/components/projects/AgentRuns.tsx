"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import type { MatterAgentPage, MatterAgentRun } from "@northwrit/contracts";
import { listMatterAgentRuns } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { memoEvents } from "./MemoAgent";

function description(run: MatterAgentRun) {
    if (run.status === "review" && run.review_until && Date.parse(run.review_until) <= Date.now()) return "Review expired";
    if (run.agent === "memo") return memoEvents[run.last_event] ?? run.status;
    return {
        queued: "Waiting to prepare", running: "Checking evidence", review: "Report ready to review",
        partial: "Check report inputs", completed: "Report saved", failed: "Preparation failed", cancelled: "Stopped",
    }[run.status];
}

function decision(run: MatterAgentRun) {
    if (run.agent === "contract") return "Review sharing";
    return { sources: "Review sources", claims: "Check citations", changes: "Revise memo", approval: "Review memo" }[run.phase];
}

export function AgentRuns({ projectId, approvals }: { projectId: string; approvals: boolean }) {
    const [page, setPage] = useState<MatterAgentPage>();
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [cursor, setCursor] = useState<string | null>(null);
    const path = `/projects/${encodeURIComponent(projectId)}/agents`;
    const title = approvals ? "Approvals" : "Runs";

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout>;
        async function load() {
            try {
                const data = await listMatterAgentRuns(projectId, approvals ? "approvals" : "runs", cursor, signal);
                if (signal.aborted) return;
                setPage(data);
                const active = data.items.some(item => item.status === "running" || item.status === "queued");
                if (active || approvals) timer = setTimeout(load, active ? 3000 : 30000);
            } catch (cause) {
                if (signal.aborted) return;
                setPage(undefined);
                setError(userFacingApiError(cause, "Could not load the private run list."));
            }
        }
        void load();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [projectId, approvals, cursor, reload]);

    function show(before: string | null) {
        setError("");
        setPage(undefined);
        setCursor(before);
        setReload(n => n + 1);
    }

    return <GlassCardUI><section aria-label={title} className="min-w-0 space-y-4 p-5 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-medium">{title}</h2>
            <PillButtonUI tone="white" onClick={() => show(null)}>{cursor ? "Latest runs" : "Refresh runs"}</PillButtonUI>
        </div>
        {approvals && <p className="text-muted-foreground">Your pending decisions for this Matter. Check the evidence and deadline before sharing. Folio approval is separate.</p>}
        {error ? <p role="alert">{error}</p> : !page ? <p role="status">Loading {title.toLowerCase()}…</p> :
            !page.items.length ? <p role="status">{approvals ? "No pending decisions." : "No runs here yet. Choose a starter in My Agents."}</p> :
                <ul className="space-y-2">{page.items.map(run => {
                    const query = run.agent === "contract"
                        ? { notice: run.id, product: run.product_id, version: run.version_id }
                        : { run: run.id };
                    const deadline = run.status === "review" && run.review_until;
                    return <li key={run.id}>
                        <Link href={{ pathname: path, query }}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-app-surface p-4 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="min-w-0 space-y-1">
                                <span className="block font-medium">{run.agent === "memo" ? "Research Memo" : "Contract Review"} · {description(run)}</span>
                                <span className="block text-muted-foreground">
                                    {run.agent === "memo" ? "Revision" : "Attempt"} {run.revision} · Started {new Date(run.created_at).toLocaleString()}
                                </span>
                                {deadline && <span className="block">Review by {new Date(deadline).toLocaleString()}</span>}
                            </span>
                            <span className="underline underline-offset-4">{approvals ? decision(run) : "Open run"}</span>
                        </Link>
                    </li>;
                })}</ul>}
        {page?.next && <PillButtonUI tone="white" onClick={() => show(page.next)}>Older runs</PillButtonUI>}
    </section></GlassCardUI>;
}
