"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Blocks, Clock3, ListChecks, UsersRound } from "lucide-react";
import { GlassCardUI, NorthWritIcon, PillButtonUI } from "@northwrit/ui";
import type { AgentLibrary, AgentLibraryAction, LibraryRun } from "@northwrit/contracts";
import { PageHeader } from "@/app/components/shared/PageHeader";
import { PAGE_HEADER_TITLE_CLASS } from "@/app/components/shared/pageHeaderStyles";
import { useWorkspaceParam } from "@/app/contexts/WorkspaceContext";
import { changeAgentLibrary, loadAgentLibrary } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { MatterDirectory } from "./MatterDirectory";
import { StarterCatalog } from "./StarterCatalog";
import { NoticeStudio } from "./NoticeStudio";

const agents = { overview: "Overview", mine: "My Agents", builder: "Agent Builder", teams: "Teams",
    runs: "Runs", approvals: "Approvals", resources: "Resources" };
const lexhub = { discover: "Discover", agents: "Agents", installed: "Installed" };
const link = "font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

export function AgentHome({ catalog = false }: { catalog?: boolean }) {
    const workspace = useWorkspaceParam();
    const title = catalog ? "LexHub" : "Agents";
    return <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <PageHeader>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1.5 font-serif text-xl font-medium">
                    <span aria-hidden="true"><NorthWritIcon size={24} /></span>
                    NorthWrit
                </span>
                <h1 className={PAGE_HEADER_TITLE_CLASS + " border-l border-border pl-3"}>{title}</h1>
            </div>
        </PageHeader>
        <Suspense fallback={<Loading />}>
            {workspace ? <Workspace key={workspace} workspace={workspace} catalog={catalog} /> : <Loading />}
        </Suspense>
    </div>;
}

function Loading() {
    return <div className="mx-auto w-full max-w-5xl space-y-4 p-6">
        <p className="text-sm text-muted-foreground" role="status">Loading workspace…</p>
        <div aria-hidden className="h-24 rounded-2xl bg-app-surface-active motion-safe:animate-pulse" />
    </div>;
}

function Workspace({ workspace, catalog }: { workspace: string; catalog: boolean }) {
    const params = useSearchParams();
    const router = useRouter();
    const sections = catalog ? lexhub : agents;
    const requested = params.get("view") ?? "";
    const view = Object.hasOwn(sections, requested) ? requested : catalog ? "discover" : "overview";
    const path = catalog ? "/lexhub" : "/agents";
    const [data, setData] = useState<AgentLibrary>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [reload, setReload] = useState(0);
    const active = useRef(false);
    const lock = useRef(false);

    useEffect(() => {
        active.current = true;
        const controller = new AbortController();
        loadAgentLibrary(workspace, controller.signal).then(result => {
            if (!controller.signal.aborted) setData(result);
        }).catch(cause => {
            if (!controller.signal.aborted) setError(userFacingApiError(cause, "Could not open this workspace."));
        });
        return () => { active.current = false; controller.abort(); };
    }, [workspace, reload]);

    function refresh() {
        if (lock.current) return;
        setError("");
        setMessage("");
        setData(undefined);
        setReload(n => n + 1);
    }

    async function change(action: AgentLibraryAction) {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setMessage("");
        setError("");
        try {
            const result = await changeAgentLibrary(workspace, action);
            if (!active.current) return;
            setData(result);
            if (action.action === "copy" && result.copied_to) {
                router.push("/projects/" + encodeURIComponent(result.copied_to) +
                    "/agents?view=builder&source=" + encodeURIComponent(action.source_run));
            }
            setMessage(({ install: "Added to My Agents.", remove: "Removed from My Agents.",
                save: "Private version saved.", restore: "Restored as a new version.",
                copy: "Draft created. Test it in the Matter before enabling." })[action.action]);
        } catch (cause) {
            if (active.current) setError(userFacingApiError(cause, "Could not confirm the change. Refresh to check its status."));
        } finally {
            lock.current = false;
            if (active.current) setBusy(false);
        }
    }

    return <div key={view} className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6 text-sm [overflow-wrap:anywhere]">
            <nav className="flex flex-wrap gap-1.5" aria-label={catalog ? "LexHub sections" : "Agents sections"}>
                {Object.entries(sections).map(([key, label]) => <Link key={key} href={path + "?view=" + key}
                    aria-current={view === key ? "page" : undefined}
                    className="rounded-full px-4 py-2 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-app-surface-active aria-[current=page]:font-medium">
                    {label}
                </Link>)}
            </nav>
            {error && <div role="alert">{error} <PillButtonUI tone="white" disabled={busy} onClick={refresh}>Refresh</PillButtonUI></div>}
            {message && <p role="status">{message}</p>}
            {!data && !error && <Loading />}
            {data && (catalog || view === "mine" || view === "resources"
                ? <StarterCatalog view={view} data={data} change={change} busy={busy} />
                : view === "builder" || view === "teams"
                ? <NoticeStudio key={data.versions[0]?.id ?? "new"} team={view === "teams"} data={data} change={change} busy={busy} />
                : view === "runs" || view === "approvals"
                ? <Activity data={data} pending={view === "approvals"} refresh={refresh} />
                : <Overview data={data} />)}
            {!catalog && view === "overview" && <MatterDirectory contract={params.get("start") === "contract"} />}
        </div>
    </div>;
}

function Overview({ data }: { data: AgentLibrary }) {
    const cards = [
        { icon: UsersRound, title: "My Agents", text: data.installed.length + " installed", href: "/agents?view=mine" },
        { icon: ListChecks, title: "Approvals", text: data.pending_count + " awaiting review", href: "/agents?view=approvals" },
        { icon: Clock3, title: "Runs", text: data.recent.length ? "Resume recent work" : "No runs yet", href: "/agents?view=runs" },
    ];
    return <section aria-label="Workspace overview" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-2xl">Your workspace</h2>
            <Link className={"flex items-center gap-2 " + link} href="/lexhub"><Blocks aria-hidden size={16} />Explore LexHub</Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
            {cards.map(({ icon: Icon, title, text, href }) => <GlassCardUI key={title}>
                <Link className="block space-y-2 rounded-2xl p-4 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring" href={href}>
                    <span className="flex items-center gap-2 font-medium"><Icon size={16} aria-hidden />{title}
                        <ArrowUpRight size={15} className="ml-auto" aria-hidden /></span>
                    <span className="block text-muted-foreground">{text}</span>
                </Link>
            </GlassCardUI>)}
        </div>
    </section>;
}

export function runPath(run: LibraryRun) {
    const params = run.agent === "contract" ? new URLSearchParams({
        notice: run.id, product: run.product_id!, version: run.version_id!,
    }) : new URLSearchParams({ run: run.id });
    return "/projects/" + encodeURIComponent(run.project_id) + "/agents?" + params;
}

function Activity({ data, pending, refresh }: { data: AgentLibrary; pending: boolean; refresh: () => void }) {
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
