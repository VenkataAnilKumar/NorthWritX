"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FormTextInput } from "@/app/components/ui/form-field";
import { NoticeExample } from "./NoticeExample";
import { agentStarters, type LibraryProps } from "./starters";

const link = "inline-flex items-center gap-1 font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

export function StarterCatalog({ data, view, change, busy }: LibraryProps & { view: string }) {
    const [search, setSearch] = useState("");
    const [removing, setRemoving] = useState("");
    const resources = view === "resources";
    const mine = view === "mine";
    const installedView = view === "installed" || mine;
    const starters = agentStarters(data.memo_project ? "/projects/" + encodeURIComponent(data.memo_project) : "",
        Boolean(data.memo_project));
    const query = search.trim().toLowerCase();
    const items = starters.filter(item => (!installedView || data.installed.includes(item.id)) &&
        [item.name, item.skill, item.purpose, item.scope, item.publisher, item.id].join(" ").toLowerCase().includes(query));
    return <section className="@container space-y-5">
        <header className="space-y-2">
            <h2 className="font-serif text-2xl">{resources ? "Starter skills" : mine ? "My Agents" :
                installedView ? "Installed in this workspace" : view === "discover" ? "Discover legal agents" : "Agent catalog"}</h2>
            <p className="text-muted-foreground">{resources ? "Each starter uses a fixed skill. Inspect the method before choosing a Matter."
                : installedView ? "These starters are private to you in the selected workspace. Matter setups stay with their original evidence."
                : "Install a starter for yourself. Installation does not access files, connect accounts or start a run."}</p>
        </header>
        <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
            <FormTextInput className="pl-10" type="search" aria-label="Search agents and skills" placeholder="Search agents and skills…"
                value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        {!items.length && <p role="status">{query ? "No matching agents or skills." : "No installed agents yet."}{" "}
            {query ? <PillButtonUI tone="white" onClick={() => setSearch("")}>Clear search</PillButtonUI>
                : <Link href="/lexhub" className={link}>Discover agents</Link>}</p>}
        <div className={installedView ? "grid gap-4 md:grid-cols-2" : "grid grid-cols-1 gap-4"}>
            {items.map(item => {
                const installed = data.installed.includes(item.id);
                const contract = item.id === "contract-notice@1";
                const Icon = item.icon;
                return <GlassCardUI key={item.id}>
                    <article className={installedView ? "h-full" : "grid gap-2 @3xl:grid-cols-2 @3xl:gap-5"}>
                        <div className="flex h-full min-w-0 flex-col gap-4 p-5">
                            <div className="flex items-center gap-3">
                                <span className="rounded-xl bg-app-surface-active p-3"><Icon size={21} aria-hidden /></span>
                                <div><h3 className="text-lg font-medium">{resources ? item.skill : item.name}</h3>
                                    <p className="text-xs text-muted-foreground">{item.publisher} · {item.id}</p></div>
                            </div>
                            <p>{item.purpose}</p>
                            <p className="text-muted-foreground">{item.output}</p>
                            {(contract || installedView) && <StarterDetails item={item} expanded={view === "agents" || resources} />}
                            <div className="flex flex-wrap items-center gap-4">
                                {mine || resources ? <>
                                    <Link className={link} href={contract ? "/agents?view=overview&start=contract" : item.href}>
                                        {contract ? "Choose a Matter" : "Open Research Memo"}<ArrowUpRight aria-hidden size={15} />
                                    </Link>
                                    {contract && installed && <Link className={link} href="/agents?view=builder">Configure preset</Link>}
                                </> : !installed ?
                                    <PillButtonUI tone="black" disabled={busy} onClick={() => void change({ action: "install", resource: item.id })}>
                                        Install {item.name}
                                    </PillButtonUI>
                                    : <>
                                        <Link className={link} href="/agents?view=mine">Open My Agents</Link>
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
                        {!installedView && <div className="min-w-0 p-2">
                            {contract ? <NoticeExample /> : <div className="p-3"><StarterDetails item={item} expanded /></div>}
                        </div>}
                    </article>
                </GlassCardUI>;
            })}
        </div>
        {mine && <Link className={link} href="/lexhub?view=installed">Manage installations in LexHub</Link>}
    </section>;
}

function StarterDetails({ item, expanded }: { item: ReturnType<typeof agentStarters>[number]; expanded: boolean }) {
    return <details open={expanded}>
        <summary className="cursor-pointer font-medium focus-visible:ring-2 focus-visible:ring-ring">How it works and what it needs</summary>
        <div className="mt-3 space-y-2 text-muted-foreground">
            <p>{item.inputs}</p>
            <p>{item.method}</p>
            <p>{item.scope}</p>
            <p>{item.id === "contract-notice@1" ? "Requires Matter edit access. No external actions." : "Restricted to the designated Ontario pilot Matter and reviewer."}</p>
            <p>Included · AGPL-3.0-only</p>
        </div>
    </details>;
}
