"use client";

import Link from "next/link";
import { useState } from "react";
import { History } from "lucide-react";
import { GlassCardUI, ModalUI, PillButtonUI } from "@northwrit/ui";
import type { AgentLibrary, LibraryRun } from "@northwrit/contracts";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { useAgentLibrary } from "./useAgentLibrary";

const link = "font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

export function AgentActivityButton() {
    const { accountId, workspaceId } = useWorkspace();
    if (!workspaceId) return null;
    return <ActivityLauncher key={JSON.stringify([accountId, workspaceId])} workspace={workspaceId} />;
}

function ActivityLauncher({ workspace }: { workspace: string }) {
    const [open, setOpen] = useState(false);
    return <>
        <PillButtonUI tone="white" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <History size={15} aria-hidden="true" />Agent activity
        </PillButtonUI>
        {open && <ModalUI open onClose={() => setOpen(false)} ariaLabel="Agent activity"
            breadcrumbs={["Agent activity"]} className="max-h-[85dvh]">
            <ActivityDialog workspace={workspace} />
        </ModalUI>}
    </>;
}

function ActivityDialog({ workspace }: { workspace: string }) {
    const [pending, setPending] = useState(false);
    const { data, error, refresh } = useAgentLibrary(workspace, true);
    return <div data-modal-scroll className="min-h-0 space-y-4 overflow-y-auto pb-5 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show activity">
            <PillButtonUI tone={pending ? "white" : "black"} aria-pressed={!pending}
                onClick={() => setPending(false)}>Runs</PillButtonUI>
            <PillButtonUI tone={pending ? "black" : "white"} aria-pressed={pending}
                onClick={() => setPending(true)}>Approvals</PillButtonUI>
        </div>
        {error ? <div role="alert">{error} <PillButtonUI tone="white" onClick={refresh}>Retry</PillButtonUI></div>
            : data ? <Activity data={data} pending={pending} refresh={refresh} />
            : <p role="status">Loading private activity…</p>}
        <Link className={link} href="/agents?view=overview&start=contract" prefetch={false}>Start a Contract Review</Link>
    </div>;
}

function runPath(run: LibraryRun) {
    const params = run.agent === "contract" ? new URLSearchParams({
        notice: run.id, product: run.product_id!, version: run.version_id!,
    }) : new URLSearchParams({ run: run.id });
    return "/projects/" + encodeURIComponent(run.project_id) + "/agents?" + params;
}

export function Activity({ data, pending, refresh }: { data: AgentLibrary; pending: boolean; refresh: () => void }) {
    const rows = pending ? data.pending : data.recent;
    return <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-medium">{pending ? "Pending decisions" : "Recent runs"}</h2>
            <PillButtonUI tone="white" onClick={refresh}>Refresh activity</PillButtonUI>
        </div>
        <p className="text-muted-foreground">{pending ? "Up to ten decisions, earliest deadline first." : "Your ten latest starts across Matters."}{" "}
            <Link className={link} href="/agents">Browse full history by Matter</Link>
        </p>
        {!rows.length && <p role="status">{pending ? "No decisions waiting for you." : "No runs in this workspace yet."}</p>}
        {rows.map(row => <GlassCardUI key={row.id}>
            <Link href={runPath(row)} prefetch={false} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0"><strong>{row.agent === "contract" ? "Contract Review" : "Research Memo"}</strong> · {row.matter}
                    <span className="mt-1 block text-muted-foreground">{row.pending && row.review_until
                        ? "Review by " + new Date(row.review_until).toLocaleString()
                        : "Started " + new Date(row.created_at).toLocaleString()}</span>
                </span>
                <span className={link}>{row.pending ? "Review decision" : "Open run · " + row.status}</span>
            </Link>
        </GlassCardUI>)}
    </section>;
}
