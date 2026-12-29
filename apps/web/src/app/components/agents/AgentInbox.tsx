"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import type { AgentLibrary, LibraryRun } from "@northwrit/contracts";
import { runPath } from "./AgentActivity";
import TaskList from "./lobehub/Task";
import { InboxFinding } from "./InboxFinding";
import { RunRow, agentName } from "./ActivityWorkspace";
import { AgentPageIntro } from "./AgentPageIntro";
import { AgentSearch } from "./AgentSearch";
import { activityLabel } from "./RunSummary";

// Pending is ordered by deadline and can include runs outside the recent window.
// The pending copy wins when both windows contain the same run.
function inboxRows(data: AgentLibrary) {
    const rows = new Map<string, LibraryRun>();
    for (const row of [...data.pending, ...data.recent]) {
        if (!rows.has(row.id)) rows.set(row.id, row);
    }
    return [...rows.values()];
}

function category(row: LibraryRun) {
    if (row.pending) return "Pending approvals";
    switch (row.status) {
        case "running":
        case "queued": return "In progress";
        case "partial":
        case "failed": return "Needs attention";
        case "completed": return "Completed";
        default: return "History";
    }
}

const filters = ["All activity", "Pending approvals", "Needs attention", "In progress", "Completed", "History"];

export function AgentInbox({ data, refresh, failed }: {
    data?: AgentLibrary; refresh: () => void; failed: boolean;
}) {
    const heading = useRef<HTMLHeadingElement>(null);
    const origin = useRef<string | undefined>(undefined);
    const [selected, setSelected] = useState<string>();
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState(filters[0]);
    const query = search.trim().toLowerCase();
    const rows = data ? inboxRows(data) : [];
    const visible = rows.filter(row => (filter === filters[0] || filter === category(row)) &&
        [row.matter, agentName(row), activityLabel(row), category(row)].join(" ").toLowerCase().includes(query));
    const waiting = visible.filter(row => row.pending);
    const recent = visible.filter(row => !row.pending);

    const task = visible.find(row => row.id === selected);
    const taskId = task?.id;
    useEffect(() => {
        if (taskId) {
            heading.current?.focus();
        } else if (origin.current) {
            document.getElementById("finding-" + origin.current)?.focus();
            origin.current = undefined;
        }
    }, [taskId]);

    if (task) return <section aria-label="Agent Inbox" className="@container space-y-4">
        <button type="button" className="agent-chip" onClick={() => setSelected(undefined)}>
            <ArrowRight size={14} className="rotate-180" aria-hidden /> Back to Agent Inbox
        </button>
        <div className="flex flex-col gap-4 @3xl:flex-row @3xl:items-start">
            <TaskList rows={visible} taskId={task.id} select={setSelected} handleViewAll={() => setSelected(undefined)} />
            <article aria-label="Selected task" className="agent-paper agent-activity min-w-0 flex-1">
                <h2 ref={heading} tabIndex={-1} className="px-5 py-4 font-serif text-2xl @xl:px-7">
                    {agentName(task)} · {task.matter}
                </h2>
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 pb-4 @xl:px-7">
                    <span className="text-muted-foreground">{task.pending && task.review_until ?
                        <>Review by <time dateTime={task.review_until}>{new Date(task.review_until).toLocaleString()}</time></>
                        : activityLabel(task)}</span>
                    <Link href={runPath(task)} prefetch={false} className="agent-chip">
                        {task.pending ? "Review decision" : "Open run"} <ArrowRight size={14} aria-hidden />
                    </Link>
                </div>
                {task.pending && task.agent === "contract" && task.product_id && task.version_id && task.review_until &&
                    <InboxFinding key={task.id} row={task} />}
            </article>
        </div>
    </section>;

    return <section aria-label="Agent Inbox" className="space-y-5">
        <AgentPageIntro title="Agent Inbox" description="Search the next 10 decisions and the 10 latest runs across your Matters.">
            <AgentSearch label="Search by Matter, agent or status" value={search} onChange={value => { setSelected(undefined); setSearch(value); }} />
        </AgentPageIntro>
        <div className="agent-paper agent-activity">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 @xl:px-7">
                <select aria-label="Filter Agent Inbox" className="agent-chip cursor-pointer"
                    value={filter} onChange={event => { setSelected(undefined); setFilter(event.target.value); }}>
                    {filters.map(name => <option key={name}>{name}</option>)}
                </select>
                <button type="button" className="agent-chip" disabled={!data} onClick={() => { setSelected(undefined); refresh(); }}>
                    <RefreshCw size={14} aria-hidden /> Refresh activity
                </button>
            </div>
            {!data ? failed ? <p className="p-6 text-center">Activity unavailable. Use Refresh above to try again.</p>
                : <div role="status" className="space-y-4 p-6">
                    <p>Loading private activity…</p>
                    {[0, 1, 2].map(i => <div key={i} aria-hidden className="h-16 rounded-xl bg-app-surface-active motion-safe:animate-pulse" />)}
                </div> : <>
                {waiting.length > 0 && <>
                    <h3 className="px-5 pb-3 font-serif text-2xl @xl:px-7">Pending approvals</h3>
                    <ul>{waiting.map(row => <RunRow key={row.id} row={row}>
                        {row.agent === "contract" && row.product_id && row.version_id && row.review_until && <>
                            <div className="px-5 pb-4 @xl:px-7">
                                <button type="button" className="agent-chip" id={"finding-" + row.id}
                                    onClick={() => { origin.current = row.id; setSelected(row.id); }}>
                                    View finding
                                </button>
                            </div>
                        </>}
                    </RunRow>)}</ul>
                </>}
                {recent.length > 0 && <>
                    <h3 className="px-5 py-3 font-serif text-2xl @xl:px-7">Recent activity</h3>
                    <ul>{recent.map(row => <RunRow key={row.id} row={row} />)}</ul>
                </>}
                <footer className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-[13px] @xl:px-7">
                    <p role="status" className="text-muted-foreground">
                        {!rows.length ? "No activity yet. Choose New task to get started."
                            : !visible.length ? "No matches in the loaded activity."
                            : filter === "Pending approvals" ? `Showing ${waiting.length} of ${data.pending_count} pending decisions.`
                            : `Showing ${visible.length} of ${rows.length} loaded runs.`}
                    </p>
                    {(query || filter !== filters[0]) && <button type="button" className="agent-chip"
                        onClick={() => { setSearch(""); setFilter(filters[0]); }}>Clear filters</button>}
                    <Link className="inline-flex items-center gap-1.5 font-medium text-[var(--workspace-accent)] hover:underline"
                        href="/agents?view=overview">Browse full history by Matter <ArrowRight size={14} aria-hidden /></Link>
                </footer>
            </>}
        </div>
    </section>;
}
