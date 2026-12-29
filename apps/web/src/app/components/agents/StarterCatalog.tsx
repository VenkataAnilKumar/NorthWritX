"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, Check, ChevronDown, Clock3, Plus, Settings2 } from "lucide-react";
import { PillButtonUI } from "@northwrit/ui";
import { AgentViewAllPage, filterAgentItems } from "./lobehub/AgentViewAll/AgentViewAllPage";
import { AgentSearch } from "./AgentSearch";
import { runPath } from "./AgentActivity";
import { AgentPageIntro } from "./AgentPageIntro";
import { activityLabel } from "./RunSummary";
import { NoticeExample } from "./NoticeExample";
import { agentStarters, type LibraryProps } from "./starters";

const link = "inline-flex items-center gap-1.5 font-medium text-[var(--workspace-accent)] hover:underline underline-offset-4";

function agentStartersForWorkspace(memoProject: string | null) {
    return agentStarters(memoProject ? "/projects/" + encodeURIComponent(memoProject) : "", !!memoProject);
}

type Starter = ReturnType<typeof agentStarters>[number];

function StarterLinks({ item, installed }: { item: Starter; installed: boolean }) {
    const contract = item.id === "contract-notice@1";
    return <>
        <Link className="agent-action" prefetch={false} href={contract ? "/agents?view=overview&start=contract" : item.href}>
            {contract ? "Choose a Matter" : "Open Research Memo"}<ArrowUpRight aria-hidden size={15} />
        </Link>
        {contract && installed && <Link className={link} href="/agents?view=builder">Configure preset</Link>}
    </>;
}

function PresetLabel({ preset }: { preset: { name: string; revision?: number } }) {
    return <p className="flex items-start gap-2 text-[var(--workspace-accent)]">
        <Settings2 className="mt-0.5 shrink-0" size={16} aria-hidden />
        {preset.revision == null ? "Private draft" : "Version " + preset.revision} · {preset.name}
    </p>;
}

export function StarterCatalog({ data, view, change, busy }: LibraryProps & { view: string }) {
    const [search, setSearch] = useState("");
    const [removing, setRemoving] = useState("");
    const mine = view === "mine";
    const installedView = view === "installed" || mine;
    const starters = agentStartersForWorkspace(data.memo_project);
    const savedPreset = mine ? data.draft ?? data.versions[0] : undefined;
    const query = search.trim().toLowerCase();
    const directory = mine && process.env.NEXT_PUBLIC_AGENT_INBOX === "1";
    const eligible = starters.filter(item => !installedView || data.installed.includes(item.id));
    const items = directory ? filterAgentItems(eligible, search, savedPreset?.name) : eligible.filter(item =>
        [item.name, item.skill, item.purpose, item.scope, item.publisher, item.id,
            item.id === "contract-notice@1" ? savedPreset?.name : ""].join(" ").toLowerCase().includes(query));
    // Activity belongs to the starter. A run may have used a different
    // version or no preset at all.
    const activity = mine ? items.flatMap(item => {
        const run = data.recent.find(row => item.id === "contract-notice@1"
            ? row.agent === "contract" : row.agent === "memo" && row.project_id === data.memo_project);
        return run ? [{ item, run }] : [];
    }) : [];
    const title = mine ? "My Agents" :
        installedView ? "Installed in this workspace" : "Discover legal agents";
    const description = mine ? "Start a private review or pick up where you left off."
        : installedView ? "Manage your personal installations. Existing Matter setups stay in place."
        : "Add a shortcut to My Agents. This won’t open files, grant access or start a run.";

    return <section className="space-y-5">
        <AgentPageIntro title={title} description={description}>
            <AgentSearch label="Search agents and skills" value={search}
                onChange={value => { setRemoving(""); setSearch(value); }} />
        </AgentPageIntro>
        {!items.length && <div role="status" className="agent-paper space-y-4 p-8 text-center">
            <p className="font-serif text-2xl">{query ? "No matching agents or skills." : "No installed agents yet."}</p>
            {query ? <p>Clear the search or try a different name or skill.</p>
                : <Link href="/lexhub" className="agent-action">Discover agents <ArrowRight size={16} aria-hidden /></Link>}
        </div>}
        {directory ? <AgentViewAllPage items={items}>
            {item => <div className="w-full min-w-0 space-y-3 pt-3 text-left text-[13px]">
                {item.id === "contract-notice@1" && savedPreset && <PresetLabel preset={savedPreset} />}
                <StarterDetails item={item} expanded={false} />
                <div className="flex flex-wrap items-center gap-3">
                    <StarterLinks item={item} installed />
                </div>
            </div>}
        </AgentViewAllPage> : <div className={installedView && items.length > 1 ? "grid gap-5 @3xl:grid-cols-2" : "grid grid-cols-1 gap-5"}>
            {items.map(item => {
                const installed = data.installed.includes(item.id);
                const contract = item.id === "contract-notice@1";
                const Icon = item.icon;
                const preset = contract && savedPreset;
                return <article key={item.id} className={"agent-paper " + (installedView ? "flex flex-col" :
                    "grid items-center gap-2 @3xl:grid-cols-2 @3xl:gap-5")}>
                    <div className="flex min-w-0 flex-1 flex-col gap-4 p-5 @xl:p-7">
                        <div className="flex items-center gap-3">
                            <span className="agent-file shrink-0" data-memo={!contract}><Icon size={21} aria-hidden /></span>
                            <div className="min-w-0"><h3 className="font-serif text-[26px] font-medium leading-tight">{item.name}</h3>
                                <p className="text-xs text-muted-foreground">{item.publisher} · {item.id}</p></div>
                        </div>
                        <div className="space-y-2 leading-relaxed">
                            <p>{item.purpose}</p>
                            {!mine && <p className="text-muted-foreground">{item.output}</p>}
                        </div>
                        {preset && <PresetLabel preset={preset} />}
                        {(contract || installedView) && <StarterDetails item={item} expanded={false} />}
                        <div className="mt-auto flex flex-wrap items-center gap-4">
                            {mine ? <>
                                <StarterLinks item={item} installed={installed} />
                            </> : !installed ?
                                <PillButtonUI tone="black" className="agent-action" aria-label={"Add to My Agents · " + item.name} disabled={busy} onClick={() => void change({ action: "install", resource: item.id })}>
                                    <Plus size={16} aria-hidden />Add to My Agents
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
                    {!installedView && <div className="min-w-0 p-2">
                        {contract ? <NoticeExample /> : <div className="p-3"><StarterDetails item={item} expanded /></div>}
                    </div>}
                </article>;
            })}
        </div>}
        {activity.length > 0 && <section aria-label="Recent activity" className="space-y-2">
            <h3 className="font-serif text-2xl">Recent activity</h3>
            {activity.map(({ item, run }) =>
                <Link key={item.id} href={runPath(run)} prefetch={false} className="agent-last-run">
                    <Clock3 size={16} aria-hidden />
                    <span className="min-w-0 flex-1">
                        <span className="block font-medium">Latest {item.name} · {run.matter}</span>
                        {activityLabel(run)}
                    </span>
                    <ArrowRight size={16} aria-hidden />
                </Link>)}
        </section>}
        {mine && data.installed.length > 0 && <Link className={link} href="/lexhub?view=installed">Manage installations in LexHub <ArrowUpRight size={15} aria-hidden /></Link>}
    </section>;
}

function StarterDetails({ item, expanded }: { item: Starter; expanded: boolean }) {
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

export function SkillResources({ data }: Pick<LibraryProps, "data">) {
    const [search, setSearch] = useState("");
    const query = search.trim().toLowerCase();
    const items = agentStartersForWorkspace(data.memo_project).filter(item =>
        [item.name, item.skill, item.purpose, item.inputs, item.method, item.output, item.scope, item.publisher, item.id]
            .join(" ").toLowerCase().includes(query));

    return <section className="space-y-5">
        <AgentPageIntro title="Resources" description="Explore the skills available to you and the evidence each review needs.">
            <AgentSearch label="Search skills and procedures" value={search} onChange={setSearch} />
        </AgentPageIntro>
        {!items.length && <p className="agent-paper p-7 text-center" role="status">
            No matching skills. Try a different term or clear the search.
        </p>}
        {items.map(item => {
            const contract = item.id === "contract-notice@1";
            const Icon = item.icon;
            return <article key={item.id} className="agent-paper space-y-5 p-5 @xl:p-7">
                <header className="flex items-center gap-3">
                    <span className="agent-file shrink-0" data-memo={!contract}><Icon size={21} aria-hidden /></span>
                    <div className="min-w-0">
                        <p className="text-xs font-medium text-[var(--workspace-accent)]">{item.name}</p>
                        <h3 className="font-serif text-[27px] leading-tight">{item.skill}</h3>
                    </div>
                </header>
                <div className="grid items-start gap-6 @3xl:grid-cols-2">
                    <div className="space-y-4">
                        <p>{item.purpose}</p>
                        <dl className="agent-procedure">
                            <div><dt>What you need</dt><dd>{item.inputs}</dd></div>
                            <div><dt>How it works</dt><dd>{item.method}</dd></div>
                            <div><dt>Private result</dt><dd>{item.output}</dd></div>
                        </dl>
                        <div className="flex flex-wrap items-center gap-4">
                            <StarterLinks item={item} installed={data.installed.includes(item.id)} />
                        </div>
                    </div>
                    {contract ? <NoticeExample /> : <section className="agent-example space-y-3 rounded-2xl p-5">
                        <h4 className="font-serif text-2xl">Ontario pilot</h4>
                        <p>Only the designated reviewer can open the pilot Matter. Inspect all six claims in CiteCheck before sharing the memo.</p>
                        <p>{item.scope}</p>
                    </section>}
                </div>
                <footer className="flex flex-wrap justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
                    <span>{item.publisher} · {item.id} · AGPL-3.0-only</span>
                    {contract && <span>Requires Matter edit access · Rule-based · No external calls</span>}
                </footer>
            </article>;
        })}
    </section>;
}
