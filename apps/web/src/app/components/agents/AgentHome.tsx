"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Blocks, Plus } from "lucide-react";
import { PillButtonUI } from "@northwrit/ui";
import type { AgentLibraryAction } from "@northwrit/contracts";
import { AgentInbox } from "./AgentInbox";
import { AgentPermissions } from "./AgentPermissions";
import { FirmReviews, FirmSetups } from "./FirmSetups";
import { ReportFilings } from "./ReportFilings";
import { RunSchedules } from "./RunSchedules";
import { appsEnabled } from "./useReportFilings";
import { AgentOverview } from "./AgentOverview";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { changeAgentLibrary } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { ActivityWorkspace } from "./ActivityWorkspace";
import { useAgentLibrary } from "./useAgentLibrary";
import { MatterDirectory } from "./MatterDirectory";
import { SkillResources, StarterCatalog } from "./StarterCatalog";
import { appSections, catalogSections, LexHubCatalog } from "./LexHubCatalog";
import { ContractTeam } from "./NoticeTeam";
import { LegalTeam } from "./LegalTeam";
import { NoticeStudio } from "./NoticeStudio";
import AgentSidebar from "./lobehub/AgentSidebar/ProfileNav";
import { resolveAgentProfileTab } from "./lobehub/AgentProfile/tabOptions";
import MarketNav from "./lobehub/Marketplace/MarketNav";
import type { CatalogKind } from "./lobehub/Marketplace/paths";
import NavPanelPortal from "./lobehub/NavPanel/NavPanelPortal";

const agents = { overview: "Overview", mine: "My Agents", builder: "Agent Builder", teams: "Teams",
    runs: "Runs", approvals: "Approvals", resources: "Resources" };
// Overview stays reachable through New task and existing links.
const inboxSections = { inbox: "Agent Inbox", ...agents, teams: "Legal Teams", runs: "Tasks & Runs", permissions: "Permissions" };
const lexhub = { discover: "Discover", installed: "Installed" };
export function AgentHome({ catalog = false }: { catalog?: boolean }) {
    const { accountId, workspaceId: workspace } = useWorkspace();
    return <div className="agent-shell flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<Loading />}>
            {workspace ? <Workspace key={JSON.stringify([accountId, workspace])} workspace={workspace} catalog={catalog} /> : <Loading />}
        </Suspense>
    </div>;
}

function Loading({ panels = false, builder = false }: { panels?: boolean; builder?: boolean }) {
    return <div className="mx-auto w-full max-w-5xl space-y-4 p-6">
        <p className="text-sm text-muted-foreground" role="status">Loading workspace…</p>
        <div aria-hidden className="mx-auto max-w-[812px] space-y-8 py-12 motion-safe:animate-pulse">
            <div className="mx-auto h-12 w-2/3 rounded-xl bg-app-surface-active" />
            {panels ? <>
                <div className={builder ? "h-64 rounded-3xl bg-app-surface-active" : "mx-auto h-12 max-w-xl rounded-full bg-app-surface-active"} />
                <div className="grid gap-5 @3xl:grid-cols-2">
                    <div className="h-72 rounded-3xl bg-app-surface-active" />
                    <div className="h-72 rounded-3xl bg-app-surface-active" />
                </div>
            </> : <div className="h-36 rounded-3xl bg-app-surface-active" />}
        </div>
    </div>;
}

function Workspace({ workspace, catalog }: { workspace: string; catalog: boolean }) {
    const params = useSearchParams();
    const router = useRouter();
    const inboxEnabled = !catalog && process.env.NEXT_PUBLIC_AGENT_INBOX === "1";
    const marketplace = catalog && process.env.NEXT_PUBLIC_LEXHUB_CATALOG === "1";
    const apps = appsEnabled();
    const lexhubSections = apps ? appSections : catalogSections;
    const sections = marketplace ? lexhubSections : catalog ? lexhub : inboxEnabled ? inboxSections : agents;
    const requested = params.get("view") ?? "";
    const landing = inboxEnabled && !requested && !params.has("start") ? "inbox" : "overview";
    const view = Object.hasOwn(sections, requested) ? requested : marketplace ? "agents" : catalog ? "discover" : landing;
    const listing = marketplace ? params.get("item") : null;
    const path = catalog ? "/lexhub" : "/agents";
    const [taskKey, setTaskKey] = useState(0);
    const [busy, setBusy] = useState(false);
    const { data, setData, error, setError, refresh: reload } =
        useAgentLibrary(workspace, !busy && (view === "inbox" || view === "runs" || view === "approvals"));
    const [message, setMessage] = useState("");
    const sectionNav = useRef<HTMLElement>(null);
    const active = useRef(false);
    const lock = useRef(false);

    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    // A deep link or a narrower window can put the current section off screen.
    useEffect(() => {
        const nav = sectionNav.current;
        if (!nav) return;
        const revealSection = () => {
            if (nav.scrollWidth <= nav.clientWidth) return;
            const selected = nav.querySelector('[aria-current="page"]');
            selected?.scrollIntoView({ block: "nearest", inline: "center" });
        };
        if (typeof ResizeObserver === "undefined") return revealSection();
        const observer = new ResizeObserver(revealSection);
        observer.observe(nav);
        // Fonts and the pending count can move a link without resizing the bar.
        nav.querySelectorAll("a").forEach(link => observer.observe(link));
        return () => observer.disconnect();
    }, [view]);

    function refresh() {
        if (lock.current) return;
        setMessage("");
        reload();
    }

    const [editorKey, setEditorKey] = useState(0);
    const unavailable = useCallback(() => {
        setData(undefined);
        setError("This private setup is unavailable. Check your workspace and access.");
    }, [setData, setError]);

    async function change(action: AgentLibraryAction, recover?: (error: unknown) => void) {
        if (lock.current) return false;
        lock.current = true;
        setBusy(true);
        setMessage("");
        setError("");
        try {
            const result = await changeAgentLibrary(workspace, action);
            if (!active.current) return false;
            // These leave the draft alone, so unsaved Builder edits stay. Keep the draft this tab knows about.
            // Its next save then conflicts if another tab replaced it.
            const keepEdits = ["suspend", "resume", "retire", "evaluate", "submit", "cancel_release"].includes(action.action);
            setData(current => keepEdits && current ? { ...result, draft: current.draft } : result);
            // Reset after a confirmed write only. Adopting a newer baseline
            // during recovery must leave the local editor mounted.
            if (!keepEdits) setEditorKey(n => n + 1);
            if (action.action === "copy" && result.copied_to) {
                router.push("/projects/" + encodeURIComponent(result.copied_to) +
                    "/agents?view=builder&source=" + encodeURIComponent(action.source_run));
            }
            setMessage(({ policy: "Permissions saved.", install: "Added to My Agents.", remove: "Removed from My Agents.",
                draft: "Private draft saved.", test: "Sample test complete. Draft saved.", discard: "Private draft discarded.",
                save: "Private version saved.", restore: "Restored as a new version.",
                clone: "Copied to a new private draft.", suspend: "Version suspended.", resume: "Version resumed.", retire: "Version retired.",
                evaluate: "Comparison ready.", submit: "Sent to an administrator for approval.", cancel_release: "Sharing cancelled.",
                decide: "Decision saved.", withdraw_release: "Setup withdrawn.", adopt: "Saved as your next version. Test it in a Matter before enabling.",
                copy: "Draft created. Test it in the Matter before enabling." })[action.action]);
            return true;
        } catch (cause) {
            if (!active.current) return false;
            if (recover) recover(cause);
            else setError(userFacingApiError(cause, "Could not confirm the change. Refresh to check its status."));
            return false;
        } finally {
            lock.current = false;
            if (active.current) setBusy(false);
        }
    }

    const pendingCount = data?.pending_count;
    const canManage = data?.policy?.can_manage;
    const stoppedCount = data?.schedules_stopped;
    const reviewCount = data?.firm?.reviews?.filter(row => row.state === "submitted").length;
    const withdrawn = data?.policy?.withdrawn;
    // The Builder pages need an installed preset to edit.
    const section = inboxEnabled && view === "builder" && data?.installed.includes("contract-notice@1")
        ? resolveAgentProfileTab(params.get("section")) : undefined;
    const teamTab = inboxEnabled && view === "teams" ? params.get("tab") : null;
    const page = useRef<HTMLDivElement>(null);
    useEffect(() => { if (page.current) page.current.scrollTop = 0; }, [view, section, teamTab, listing]);
    const sidebar = useMemo(() => marketplace ? <MarketNav active={view as CatalogKind} labels={lexhubSections} />
        : <AgentSidebar active={view} labels={inboxSections} pendingCount={pendingCount} manage={canManage} reviewCount={reviewCount} stoppedCount={stoppedCount} profileTab={section} />,
        [marketplace, lexhubSections, view, pendingCount, canManage, reviewCount, stoppedCount, section]);
    const overview = view === "overview";
    const catalogView = catalog || view === "mine";
    const intake = overview && params.get("start") === "contract";
    const content = <div key={marketplace ? "lexhub" : view} ref={page} className="@container min-h-0 flex-1 overflow-auto text-sm [overflow-wrap:anywhere]">
        {error && <div className="mx-5 mb-3" role="alert">{error} <PillButtonUI tone="white" disabled={busy} onClick={refresh}>Refresh</PillButtonUI></div>}
        {message && <p className="mx-5 mb-3" role="status">{message}</p>}
        {withdrawn?.includes("notice-report@1") && view !== "permissions" && <p className="mx-5 mb-3" role="note">
            An administrator has withdrawn Contract Review in this workspace. You can’t start, test or share its reviews.</p>}
        {overview && !intake ? <AgentOverview key={taskKey} data={data} autoFocus={taskKey > 0} /> :
            <div className={`mx-auto space-y-6 p-4 sm:p-6 ${section ? "max-w-6xl" : "max-w-5xl"}`}>
                {intake ? <MatterDirectory contract />
                    : view === "inbox" ? <AgentInbox data={data} refresh={refresh} failed={!!error} />
                    : view === "teams" ? inboxEnabled ? <LegalTeam tab={teamTab} link={params.get("team")} withdrawn={withdrawn} /> : <ContractTeam />
                    : view === "runs" || view === "approvals"
                    ? <><ActivityWorkspace title={inboxEnabled ? inboxSections[view] : agents[view]} data={data} pending={view === "approvals"} refresh={refresh} failed={!!error} />
                        {inboxEnabled && view === "runs" && <RunSchedules workspace={workspace} activity={data} />}
                        {apps && view === "approvals" && <ReportFilings workspace={workspace} />}</>
                    : !data ? !error && <Loading panels builder={view === "builder"} />
                    : view === "permissions" ? <AgentPermissions key={editorKey + "-" + data.policy?.revision} policy={data.policy} change={change} busy={busy}>
                        <FirmReviews data={data} busy={busy} change={change} />
                    </AgentPermissions>
                    : marketplace ? <LexHubCatalog view={view as CatalogKind} listing={listing} workspace={workspace} data={data} change={change} busy={busy} />
                    : catalogView ? <><StarterCatalog view={view} data={data} change={change} busy={busy} />
                        {inboxEnabled && view === "mine" && <FirmSetups data={data} busy={busy} change={change} />}</>
                    : view === "resources" ? <SkillResources data={data} />
                    : <NoticeStudio key={editorKey} section={section} workspace={workspace} data={data} change={change} busy={busy}
                        unavailable={unavailable} adopt={setData} />}
            </div>}
    </div>;
    return <>
        <header className="agent-header">
            <div className="flex items-center gap-2">
                {catalog ? <Blocks size={18} aria-hidden /> : <Bot size={18} aria-hidden />}
                <h1 className="text-base font-semibold">{catalog ? "LexHub" : "Agents"}</h1>
            </div>
            {!inboxEnabled && !marketplace && <nav ref={sectionNav} className="ms-auto" aria-label={catalog ? "LexHub sections" : "Agents sections"}>
                {Object.entries(sections).map(([key, label]) => <Link key={key} href={path + "?view=" + key}
                    aria-description={key === "approvals" && data ? data.pending_count + " pending" : undefined}
                    aria-current={view === key ? "page" : undefined}>
                    {label}
                    {key === "approvals" && !!data?.pending_count &&
                        <span aria-hidden="true" className="ms-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{data.pending_count}</span>}
                </Link>)}
            </nav>}
            {catalog ? <Link className={marketplace ? "agent-chip ms-auto" : "agent-chip"} href="/agents">My workspace</Link>
                : <button type="button" className="agent-action" disabled={busy} onClick={() => {
                    if (!overview || intake) router.push(inboxEnabled ? "/agents?view=overview" : "/agents");
                    setTaskKey(n => n + 1);
                }}><Plus size={16} aria-hidden /> New task</button>}
        </header>
        {(inboxEnabled || marketplace) && <NavPanelPortal title={marketplace ? "LexHub" : "Agents"}>{sidebar}</NavPanelPortal>}
        {content}
        <footer className="flex shrink-0 items-center justify-between border-t border-border px-5 py-2 text-xs text-muted-foreground">
            <span>NorthWrit</span>
            {!catalog && <Link className="inline-flex items-center gap-1.5 hover:underline" href="/lexhub"><Blocks aria-hidden size={14} />Explore LexHub</Link>}
        </footer>
    </>;
}
