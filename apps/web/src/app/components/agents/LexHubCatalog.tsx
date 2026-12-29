"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUpRight, GraduationCap, Plus } from "lucide-react";
import { PillButtonUI } from "@northwrit/ui";
import { CardGrid, CatalogFrame, RowList } from "./lobehub/Marketplace/CatalogLayout";
import CatalogHeader from "./lobehub/Marketplace/CatalogHeader";
import MarketDetail, { BackLink, MarketFacts } from "./lobehub/Marketplace/MarketDetail";
import { MarketAgentAction, MarketAgentCard, MarketRow } from "./lobehub/Marketplace/MarketListing";
import MarketSection from "./lobehub/Marketplace/MarketSection";
import { catalogPath, type CatalogKind } from "./lobehub/Marketplace/paths";
import { AgentSearch } from "./AgentSearch";
import { DriveApp } from "./DriveApp";
import { FirmSetups } from "./FirmSetups";
import { NoticeExample } from "./NoticeExample";
import { agentStartersForWorkspace, StarterLinks, type Starter } from "./StarterCatalog";
import type { LibraryProps } from "./starters";

type ListedKind = Exclude<CatalogKind, "apps" | "connected">;
export const catalogSections = { agents: "Agents", skills: "Legal Skills", installed: "Installed" } satisfies Record<ListedKind, string>;
export const appSections = { agents: "Agents", skills: "Legal Skills", apps: "Apps", connected: "Connected Apps", installed: "Installed" } satisfies Record<CatalogKind, string>;

const intro: Record<ListedKind, { description: string; search: string; empty: string }> = {
    agents: { description: "Agents you can add to My Agents. Open one to see what it needs and an example.",
        search: "Search agents", empty: "No matching agents." },
    skills: { description: "The procedures these agents follow. Check the method, evidence and limits before you use one.",
        search: "Search legal skills", empty: "No matching legal skills." },
    installed: { description: "Agents you added in this workspace. Only you see this list.",
        search: "Search installed agents", empty: "No matching installed agents." },
};

const textLink = "inline-flex items-center gap-1.5 font-medium text-[var(--workspace-accent)] hover:underline underline-offset-4";

/** States the saved setup without its private name. */
function setupStatus(item: Starter, data: LibraryProps["data"]) {
    if (item.id !== "contract-notice@1") return "No setup needed";
    const version = data.versions[0] && "Setup version " + data.versions[0].revision;
    if (data.draft) return version ? version + ", with a newer draft" : "Setup draft, not saved as a version";
    return version || "Default setup";
}

export function LexHubCatalog({ view, listing, workspace, data, change, busy }: LibraryProps & {
    view: CatalogKind; listing: string | null; workspace: string;
}) {
    const router = useRouter();
    const heading = useRef<HTMLHeadingElement>(null);
    const [query, setQuery] = useState({ view, text: "" });
    const search = query.view === view ? query.text : "";
    const starters = agentStartersForWorkspace(data.memo_project);
    const page = view + "/" + (listing ?? "");
    const shown = useRef(page);

    useEffect(() => {
        if (shown.current === page) return;
        shown.current = page;
        // Following a listing or a back link removes the link that had focus.
        if (!document.activeElement || document.activeElement === document.body)
            heading.current?.focus({ preventScroll: true });
    }, [page]);

    const stopped = (item: Starter) => item.id === "contract-notice@1" && !!data.policy?.withdrawn.includes("notice-report@1");
    const isAdded = (item: Starter) => data.installed.includes(item.id);
    const remove = async (item: Starter) => {
        if (await change({ action: "remove", resource: item.id })) heading.current?.focus({ preventScroll: true });
    };

    if (view === "apps" || view === "connected") return <DriveApp view={view} listing={listing} workspace={workspace} headingRef={heading} />;

    if (listing && view !== "installed") {
        const item = starters.find(starter => (view === "skills" ? starter.skillId : starter.id) === listing);
        const back = { href: catalogPath(view), title: catalogSections[view] };
        if (!item) return <CatalogFrame>
            <div>
                <BackLink href={back.href}>{back.title}</BackLink>
                <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">This listing isn’t available</h2>
                <p className="text-muted-foreground">It may have been removed, or it isn’t offered to you in this workspace.</p>
            </div>
        </CatalogFrame>;
        return view === "skills" ? <SkillPage item={item} back={back} added={isAdded(item)} headingRef={heading} />
            : <AgentPage item={item} back={back} added={isAdded(item)} setup={setupStatus(item, data)} headingRef={heading}
                busy={busy} stopped={stopped(item)} add={() => void change({ action: "install", resource: item.id })} remove={() => remove(item)} />;
    }

    const fold = (value: string) => value.toLowerCase().replace(/\s+/g, "");
    const text = fold(search);
    const eligible = view === "installed" ? starters.filter(isAdded) : starters;
    const items = eligible.filter(item => [item.name, item.skill, item.purpose, item.inputs, item.method, item.output,
        item.scope, item.publisher, item.id].some(value => fold(value).includes(text)));

    return <CatalogFrame>
        <CatalogHeader title={catalogSections[view]} description={intro[view].description} headingRef={heading}>
            {eligible.length > 0 && <AgentSearch label={intro[view].search} value={search}
                onChange={value => setQuery({ view, text: value })} />}
        </CatalogHeader>
        {!items.length ? <div role="status" className="space-y-4 py-8 text-center">
            {text ? <>
                <p className="text-base font-semibold">{intro[view].empty}</p>
                <p className="text-muted-foreground">Clear the search or try a different term.</p>
            </> : <>
                <p className="text-base font-semibold">You haven’t added any agents.</p>
                <Link className="agent-action" href={catalogPath("agents")}>Browse agents</Link>
            </>}
        </div> : view === "agents" ? <MarketSection title="From NorthWrit" count={items.length}>
            <CardGrid>
                {items.map(item => <MarketAgentCard key={item.id} title={item.name} author={item.publisher} icon={item.icon}
                    description={item.purpose} skill={item.skill} href={catalogPath("agents", item.id)}
                    action={<MarketAgentAction title={item.name} added={isAdded(item)} disabled={busy || stopped(item)} onAdd={async () => {
                        // Its page shows how to start.
                        if (await change({ action: "install", resource: item.id })) router.push(catalogPath("agents", item.id));
                    }} />} />)}
            </CardGrid>
            {!text && <FirmSetups data={data} busy={busy} change={change} />}
        </MarketSection> : view === "skills" ? <MarketSection title="From NorthWrit" count={items.length}>
            <RowList>
                {items.map(item => <MarketRow key={item.skillId} title={item.skill} author={item.publisher} icon={GraduationCap}
                    description={"Used by " + item.name + " · " + item.processing} href={catalogPath("skills", item.skillId)} />)}
            </RowList>
        </MarketSection> : <MarketSection title="Your agents" count={items.length}>
            <RowList>
                {items.map(item => <MarketRow key={item.id} title={item.name} author={item.publisher} icon={item.icon}
                    description={item.id + " · " + setupStatus(item, data) + " · Uses " + item.skill}
                    href={catalogPath("agents", item.id)}>
                    {item.id === "contract-notice@1" && <Link className={textLink} href="/agents?view=builder">Configure preset</Link>}
                    <RemoveAgent item={item} busy={busy} remove={() => remove(item)} />
                </MarketRow>)}
            </RowList>
        </MarketSection>}
    </CatalogFrame>;
}

type PageProps = {
    item: Starter; added: boolean; back: { href: string; title: string }; headingRef: RefObject<HTMLHeadingElement | null>;
};

function AgentPage({ item, added, setup, back, headingRef, busy, stopped, add, remove }: PageProps & {
    setup: string; busy: boolean; stopped: boolean; add: () => void; remove: () => Promise<void>;
}) {
    return <MarketDetail title={item.name} description={item.purpose} icon={item.icon} back={back} headingRef={headingRef}
        status={{ active: added, label: added ? "Added" : "Not added" }}
        actions={added ? <StarterLinks item={item} installed /> :
            <PillButtonUI tone="black" className="agent-action" aria-label={"Add to My Agents · " + item.name} disabled={busy || stopped} onClick={add}>
                <Plus size={16} aria-hidden />Add to My Agents
            </PillButtonUI>}>
        <MarketSection title="What it does">
            <Procedure item={item} />
        </MarketSection>
        <MarketSection title="Skills" count={1}>
            <RowList>
                <MarketRow title={item.skill} author={item.publisher} icon={GraduationCap} description={item.processing}
                    href={catalogPath("skills", item.skillId)} />
            </RowList>
        </MarketSection>
        {item.id === "contract-notice@1" && <MarketSection title="Example"><NoticeExample /></MarketSection>}
        <MarketSection title="Your copy">
            {added ? <>
                <MarketFacts facts={[["Setup", setup], ["Available to", "Only you, in this workspace"]]} />
                <Link className={textLink + " self-start"} href="/agents?view=mine">Open My Agents <ArrowUpRight size={15} aria-hidden /></Link>
                <RemoveAgent item={item} busy={busy} remove={remove} />
            </> : <p className="text-muted-foreground">Adding it creates a shortcut for you in this workspace. It won’t open files, grant access or start a run.</p>}
        </MarketSection>
        <Information item={item} version={item.id} />
    </MarketDetail>;
}

function SkillPage({ item, added, back, headingRef }: PageProps) {
    return <MarketDetail title={item.skill} description={item.purpose} icon={GraduationCap} back={back} headingRef={headingRef}>
        <MarketSection title="Procedure">
            <Procedure item={item} />
        </MarketSection>
        <MarketSection title="Used by" count={1}>
            <RowList>
                <MarketRow title={item.name} author={item.publisher} icon={item.icon} href={catalogPath("agents", item.id)}
                    description={added ? "Added to My Agents" : "Not added. This skill comes with the agent."} />
            </RowList>
        </MarketSection>
        {item.id === "contract-notice@1" && <MarketSection title="Example"><NoticeExample /></MarketSection>}
        <Information item={item} version={item.skillId} />
    </MarketDetail>;
}

function Procedure({ item }: { item: Starter }) {
    return <MarketFacts facts={[["What you need", item.inputs], ["How it works", item.method], ["Result", item.output]]} />;
}

function Information({ item, version }: { item: Starter; version: string }) {
    return <MarketSection title="Information">
        <MarketFacts facts={[["Publisher", item.publisher], ["Version", version], ["Processing", item.processing],
            ["Access", item.access], ["Licence", "AGPL-3.0-only"]]} />
    </MarketSection>;
}

function RemoveAgent({ item, busy, remove }: { item: Starter; busy: boolean; remove: () => Promise<void> }) {
    const [asking, setAsking] = useState(false);
    const controls = useRef<HTMLDivElement>(null);
    const answered = useRef(false);
    useEffect(() => {
        if (!answered.current) return;
        // Cancel is last while asking. Remove is the only button otherwise.
        const buttons = controls.current?.querySelectorAll("button");
        buttons?.[buttons.length - 1]?.focus();
    }, [asking]);
    const ask = (next: boolean) => { answered.current = true; setAsking(next); };

    return <div ref={controls} role="group" aria-label={"Remove " + item.name} className="space-y-3">
        {asking ? <>
            <p>Remove {item.name} from My Agents? {item.id === "contract-notice@1" && "Your setup versions return if you add it again. "}Existing Matter setups and runs stay in place.</p>
            <div className="flex flex-wrap gap-2">
                <PillButtonUI tone="white" disabled={busy} onClick={() => void remove()}>Confirm removal</PillButtonUI>
                <PillButtonUI tone="white" onClick={() => ask(false)}>Cancel</PillButtonUI>
            </div>
        </> : <PillButtonUI tone="white" disabled={busy} onClick={() => ask(true)}>Remove</PillButtonUI>}
    </div>;
}
