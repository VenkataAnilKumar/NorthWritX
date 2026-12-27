"use client";

import Link from "next/link";
import { useState } from "react";
import { BriefcaseBusiness, Search } from "lucide-react";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FormTextInput } from "@/app/components/ui/form-field";
import { useDebouncedValue } from "@/app/hooks/useDebouncedValue";
import { usePaginatedProjects } from "@/app/hooks/usePaginatedProjects";
import { agentViews } from "@/app/lib/navigation";
import { can, roleFrom } from "@/app/lib/permissions";

export function MatterDirectory({ contract = false, team, onPick }: {
    contract?: boolean; team?: string; onPick?: (matter: { id: string; name: string }) => void;
}) {
    const [search, setSearch] = useState("");
    const query = useDebouncedValue(search.trim(), 250);
    const { projects, loading, error, retry, hasMore, loadMore, loadingMore, loadMoreError } =
        usePaginatedProjects({ search: query, scope: "all" });
    const pending = loading || query !== search.trim();
    return <div className="min-w-0">
        <div className="space-y-4 text-sm">
            <header className="space-y-2">
                <h2 className="text-xl font-medium">Choose a Matter</h2>
                <p className="text-muted-foreground">{onPick ? "Select an editable Matter. You will confirm the documents before running a review." : contract ? "Choose a saved draft in the selected Matter to start a notice review." : "Open your agents, resume a run or review a decision. Each Matter has its own evidence and private runs."}</p>
            </header>
            <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" />
                <FormTextInput type="search" className="pl-10" aria-label="Search matters" placeholder="Search matters…"
                    value={search} onChange={event => setSearch(event.target.value)} />
            </div>
            {pending ? <p role="status">Loading matters…</p> : error ? <div role="alert">Could not load matters.{" "}
                <PillButtonUI tone="white" onClick={retry}>Retry</PillButtonUI></div>
                : !projects.length ? <div className="space-y-2">
                    <p role="status">{query ? "No matching matters." : "Create a Matter to start using agents."}</p>
                    {query ? <PillButtonUI tone="white" onClick={() => setSearch("")}>Clear search</PillButtonUI>
                        : <Link href="/projects" className="underline">Open Matters</Link>}
                </div> : <>
                    <ul className="space-y-3">{projects.map(project => {
                        const path = "/projects/" + encodeURIComponent(project.id);
                        return <li key={project.id}><GlassCardUI>
                            <section aria-label={project.name} className="space-y-3 p-4 sm:p-5">
                                <h3 className="flex items-center gap-2 text-base font-medium [overflow-wrap:anywhere]">
                                    <BriefcaseBusiness className="size-4 shrink-0" aria-hidden />
                                    {project.name}{project.cm_number && " · " + project.cm_number}
                                </h3>
                                {can(roleFrom(project), "content.edit")
                                    ? <div className="flex flex-wrap gap-2">
                                        {onPick ? <PillButtonUI tone="white" type="button" onClick={() => onPick({ id: project.id, name: project.name })}>
                                            Use this Matter
                                        </PillButtonUI> : contract ? <Link className="font-medium underline focus-visible:ring-2 focus-visible:ring-ring"
                                            href={path + "/drafts?intake=notice" + (team ? "&team=" + encodeURIComponent(team) : "")}>Start Contract Review</Link> : (["catalog", "runs", "skills", "approvals", "builder"] as const).map(key =>
                                            <Link key={key} prefetch={false}
                                                href={path + "/agents" + (key === "runs" ? "" : "?view=" + key)}
                                                className="rounded-full bg-app-surface px-4 py-2 font-medium first:bg-app-surface-active hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                                                {agentViews[key]}
                                            </Link>)}
                                    </div>
                                    : <p>Editor access is required to use agents. <Link className="underline" href={path}>View Matter</Link></p>}
                            </section>
                        </GlassCardUI></li>;
                    })}</ul>
                    {loadMoreError && <p role="alert">Could not load more matters.</p>}
                    {hasMore && <PillButtonUI tone="white" disabled={loadingMore} onClick={() => void loadMore()}>
                        {loadingMore ? "Loading…" : loadMoreError ? "Try again" : "More matters"}
                    </PillButtonUI>}
                </>}
        </div>
    </div>;
}
