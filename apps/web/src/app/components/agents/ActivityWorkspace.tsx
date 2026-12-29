"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, CalendarClock, FileCheck2, RefreshCw } from "lucide-react";
import type { AgentLibrary, LibraryRun } from "@northwrit/contracts";
import { AgentPageIntro } from "./AgentPageIntro";
import { AgentSearch } from "./AgentSearch";
import { runPath } from "./AgentActivity";
import { activityLabel } from "./RunSummary";

export const agentName = (row: LibraryRun) => row.agent === "contract" ? "Contract Review" : "Research Memo";

export function RunRow({ row, children }: { row: LibraryRun; children?: React.ReactNode }) {
    const memo = row.agent === "memo";
    const Icon = memo ? BookOpen : FileCheck2;
    const deadline = row.pending && row.review_until;
    return <li>
        <Link href={runPath(row)} prefetch={false} className="agent-run">
            <span className="agent-file" data-memo={memo}><Icon size={19} aria-hidden /></span>
            <span className="min-w-0">
                <span className="block font-medium">{row.matter}</span>
                <span className="text-[13px] text-muted-foreground">{agentName(row)} · Started{" "}
                    <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time>
                </span>
            </span>
            <span className="agent-run-state" data-pending={row.pending}>
                {deadline ? <>
                    <CalendarClock aria-hidden size={16} />
                    <span>Review by <time dateTime={deadline}>{new Date(deadline).toLocaleString()}</time></span>
                </> : activityLabel(row)}
            </span>
            <span className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--workspace-accent)]">
                {row.pending ? "Review decision" : "Open run"} <ArrowRight size={15} aria-hidden />
            </span>
        </Link>
        {children}
    </li>;
}

// Searches the server-authorized window only. Keep the query mounted during refresh,
// but never retain a previous response in local state.
export function ActivityWorkspace({ data, pending, refresh, failed }: {
    data?: AgentLibrary; pending: boolean; refresh: () => void; failed: boolean;
}) {
    const [search, setSearch] = useState("");
    const [reviewOnly, setReviewOnly] = useState(false);
    const query = search.trim().toLowerCase();
    const rows = (pending ? data?.pending : data?.recent) ?? [];
    const filtered = rows.filter(row => (!reviewOnly || row.pending) &&
        [row.matter, agentName(row), activityLabel(row)].join(" ").toLowerCase().includes(query));
    return <section className="space-y-5">
        <AgentPageIntro title={pending ? "Approvals" : "Runs"} description={pending
            ? "Review private results before sharing. The next ten decisions appear in deadline order."
            : "Reopen your ten latest runs across Matters and check their progress."}>
            <AgentSearch label="Search by Matter, agent or status" value={search} onChange={setSearch} />
        </AgentPageIntro>
        <div className="agent-paper agent-activity">
            <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 @xl:px-7">
                <h3 className="font-serif text-2xl">{pending ? "Pending decisions" : "Recent runs"}</h3>
                <div className="flex flex-wrap items-center gap-2">
                    {!pending && <button type="button" className="agent-chip" aria-pressed={reviewOnly}
                        onClick={() => setReviewOnly(value => !value)}>Needs review</button>}
                    <button type="button" className="agent-chip" disabled={!data} onClick={refresh}>
                        <RefreshCw size={14} aria-hidden /> Refresh activity
                    </button>
                </div>
            </header>
            {!data ? failed ? <p className="p-6 text-center">Activity unavailable. Use Refresh above to try again.</p>
                : <div role="status" className="space-y-4 p-6">
                    <p>Loading private activity…</p>
                    <div aria-hidden className="h-16 rounded-xl bg-app-surface-active motion-safe:animate-pulse" />
                </div> : <>
                {!!filtered.length && <ul>{filtered.map(row => <RunRow key={row.id} row={row} />)}</ul>}
                <footer className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-[13px] @xl:px-7">
                    <p role="status" className="text-muted-foreground">
                        {!rows.length ? pending ? "No decisions waiting for you." : "No runs in this workspace yet."
                            : !filtered.length ? "No matches in this list. Clear the search or filters."
                            : pending ? "Showing " + filtered.length + " of " + data.pending_count + " pending decisions."
                            : "Showing " + filtered.length + " of " + rows.length + " recent runs."}
                    </p>
                    <Link className="inline-flex items-center gap-1.5 font-medium text-[var(--workspace-accent)] hover:underline" href="/agents?view=overview">
                        Browse full history by Matter <ArrowRight size={14} aria-hidden />
                    </Link>
                </footer>
            </>}
        </div>
    </section>;
}
