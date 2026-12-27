"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, ChevronDown, Clock3, Plus, Search, Settings2, X } from "lucide-react";
import { PillButtonUI } from "@northwrit/ui";
import { FormTextInput } from "@/app/components/ui/form-field";
import { runPath } from "./AgentActivity";
import { AgentPageIntro } from "./AgentPageIntro";
import { activityLabel } from "./RunSummary";
import { NoticeExample } from "./NoticeExample";
import { agentStarters, type LibraryProps } from "./starters";

const link = "inline-flex items-center gap-1.5 font-medium text-[var(--workspace-accent)] hover:underline underline-offset-4";

export function StarterCatalog({ data, view, change, busy }: LibraryProps & { view: string }) {
    const searchInput = useRef<HTMLInputElement>(null);
    const [search, setSearch] = useState("");
    const [removing, setRemoving] = useState("");
    const resources = view === "resources";
    const mine = view === "mine";
    const installedView = view === "installed" || mine;
    const starters = agentStarters(data.memo_project ? "/projects/" + encodeURIComponent(data.memo_project) : "",
        Boolean(data.memo_project));
    const savedPreset = mine ? data.draft ?? data.versions[0] : undefined;
    const query = search.trim().toLowerCase();
    const items = starters.filter(item => (!installedView || data.installed.includes(item.id)) &&
        [item.name, item.skill, item.purpose, item.scope, item.publisher, item.id,
            item.id === "contract-notice@1" ? savedPreset?.name : ""].join(" ").toLowerCase().includes(query));
    const title = resources ? "Starter skills" : mine ? "My Agents" :
        installedView ? "Installed in this workspace" : view === "discover" ? "Discover legal agents" : "Agent catalog";
    const description = resources ? "Explore the steps and evidence behind each starter."
        : mine ? "Start a private review or pick up where you left off."
        : installedView ? "Manage your personal installations. Existing Matter setups stay in place."
        : "Inspect a skill before installing it. Installation never opens files or starts a run.";

    return <section className="space-y-5">
        <AgentPageIntro title={title} description={description}>
            <div className="agent-search relative mx-auto">
                <Search className="pointer-events-none absolute left-5 top-1/2 size-[18px] -translate-y-1/2" aria-hidden />
                <FormTextInput ref={searchInput} className="pl-12 pr-12" type="search" aria-label="Search agents and skills" placeholder="Search agents and skills…"
                    value={search} onChange={event => { setRemoving(""); setSearch(event.target.value); }} />
                {search && <button type="button" aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 hover:bg-app-surface-active"
                    onClick={() => {
                        searchInput.current?.focus();
                        setRemoving("");
                        setSearch("");
                    }}><X size={16} aria-hidden /></button>}
            </div>
        </AgentPageIntro>
        {!items.length && <div role="status" className="agent-paper space-y-4 p-8 text-center">
            <p className="font-serif text-2xl">{query ? "No matching agents or skills." : "No installed agents yet."}</p>
            {query ? <p>Clear the search or try a different name or skill.</p>
                : <Link href="/lexhub" className="agent-action">Discover agents <ArrowRight size={16} aria-hidden /></Link>}
        </div>}
        <div className={installedView && items.length > 1 ? "grid gap-5 @3xl:grid-cols-2" : "grid grid-cols-1 gap-5"}>
            {items.map(item => {
                const installed = data.installed.includes(item.id);
                const contract = item.id === "contract-notice@1";
                const Icon = item.icon;
                const recent = mine && data.recent.find(row => contract ? row.agent === "contract"
                    : row.agent === "memo" && row.project_id === data.memo_project);
                const preset = contract && savedPreset;
                return <article key={item.id} className={"agent-paper " + (installedView ? "flex flex-col" :
                    "grid items-center gap-2 @3xl:grid-cols-2 @3xl:gap-5")}>
                    <div className="flex min-w-0 flex-1 flex-col gap-4 p-5 @xl:p-7">
                        <div className="flex items-center gap-3">
                            <span className="agent-file shrink-0" data-memo={!contract}><Icon size={21} aria-hidden /></span>
                            <div className="min-w-0"><h3 className="font-serif text-[26px] font-medium leading-tight">{resources ? item.skill : item.name}</h3>
                                <p className="text-xs text-muted-foreground">{item.publisher} · {item.id}</p></div>
                        </div>
                        <div className="space-y-2 leading-relaxed">
                            <p>{item.purpose}</p>
                            {!mine && <p className="text-muted-foreground">{item.output}</p>}
                        </div>
                        {preset && <p className="flex items-start gap-2 text-[var(--workspace-accent)]">
                            <Settings2 className="mt-0.5 shrink-0" size={16} aria-hidden />
                            {"revision" in preset ? "Version " + preset.revision : "Private draft"} · {preset.name}
                        </p>}
                        {(contract || installedView) && <StarterDetails item={item} expanded={view === "agents" || resources} />}
                        <div className="mt-auto flex flex-wrap items-center gap-4">
                            {mine || resources ? <>
                                <Link className="agent-action" href={contract ? "/agents?view=overview&start=contract" : item.href}>
                                    {contract ? "Choose a Matter" : "Open Research Memo"}<ArrowUpRight aria-hidden size={15} />
                                </Link>
                                {contract && installed && <Link className={link} href="/agents?view=builder">Configure preset</Link>}
                            </> : !installed ?
                                <PillButtonUI tone="black" className="agent-action" disabled={busy} onClick={() => void change({ action: "install", resource: item.id })}>
                                    <Plus size={16} aria-hidden />Install {item.name}
                                </PillButtonUI>
                                : <>
                                    <Link className={link} href="/agents?view=mine"><Check size={16} aria-hidden /> Open My Agents</Link>
                                    {removing !== item.id ? <PillButtonUI tone="white" disabled={busy} onClick={() => setRemoving(item.id)}>Remove</PillButtonUI> :
                                        <div className="space-y-3">
                                            <p>Remove this starter from My Agents? {contract && "Your preset history returns on reinstall. "}Existing Matter setups and runs are independent.</p>
                                            <div className="flex flex-wrap gap-2">
                                                <PillButtonUI tone="white" disabled={busy} onClick={() => {
                                                    setRemoving("");
                                                    void change({ action: "remove", resource: item.id });
                                                }}>Confirm removal</PillButtonUI>
                                                <PillButtonUI tone="white" onClick={() => setRemoving("")}>Cancel</PillButtonUI>
                                            </div>
                                        </div>}
                                </>}
                        </div>
                    </div>
                    {recent && <Link href={runPath(recent)} prefetch={false} className="agent-last-run">
                        <Clock3 size={16} aria-hidden />
                        <span className="min-w-0 flex-1">
                            <span className="block text-xs text-muted-foreground">Latest run · {recent.matter}</span>
                            {activityLabel(recent)}
                        </span>
                        <ArrowRight size={16} aria-hidden />
                    </Link>}
                    {!installedView && <div className="min-w-0 p-2">
                        {contract ? <NoticeExample /> : <div className="p-3"><StarterDetails item={item} expanded /></div>}
                    </div>}
                </article>;
            })}
        </div>
        {mine && data.installed.length > 0 && <Link className={link} href="/lexhub?view=installed">Manage installations in LexHub <ArrowUpRight size={15} aria-hidden /></Link>}
    </section>;
}

function StarterDetails({ item, expanded }: { item: ReturnType<typeof agentStarters>[number]; expanded: boolean }) {
    return <details open={expanded} className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-[var(--workspace-accent)] [&::-webkit-details-marker]:hidden">
            How it works and what it needs
            <ChevronDown size={16} className="shrink-0 group-open:rotate-180" aria-hidden />
        </summary>
        <div className="mt-3 space-y-2 text-muted-foreground">
            <p>{item.inputs}</p>
            <p>{item.method}</p>
            <p>{item.scope}</p>
            <p>{item.id === "contract-notice@1" ? "Requires Matter edit access. No external actions." : "Restricted to the designated Ontario pilot Matter and reviewer."}</p>
            <p>Included · AGPL-3.0-only</p>
        </div>
    </details>;
}
