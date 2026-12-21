"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, FileCheck2 } from "lucide-react";
import { GlassCardUI } from "@northwrit/ui";
import { AgentBuilder } from "./AgentBuilder";
import { AgentRuns } from "./AgentRuns";
import { MemoAgent } from "./MemoAgent";
import { NoticeRuns } from "./NoticeRuns";
import { ProjectSectionToolbar, useProjectWorkspace } from "./ProjectWorkspace";

const views = { runs: "Runs", catalog: "My Agents", skills: "Skills", approvals: "Approvals", builder: "Build Agent" };
type View = keyof typeof views;
export type AgentSelection = {
    view?: View;
    sourceId?: string;
    runId?: string;
    starter?: string;
    contract?: { id: string; product: string; version: string };
};

function Starters({ path, research, skills }: { path: string; research: boolean; skills: boolean }) {
    const starters = [{
        name: "Contract Review", icon: FileCheck2, skill: "Notice period comparison",
        purpose: "Compare an amended notice period with the ceiling in your playbook.",
        inputs: "A saved draft with the agreement and amendment, both notice clauses and a rule you own.",
        method: "Evidence Review checks both pinned excerpts. Contract Review calculates the difference. Work Product Drafting prepares the report.",
        scope: "notice-report@1 · Rule-based · No model call",
        output: "A private report. You decide whether to share a draft with the Matter.",
        href: path + "/drafts?intake=notice",
    }];
    if (research) starters.push({
        name: "Research Memo", icon: BookOpen, skill: "Ontario email formation",
        purpose: "Assess how two businesses may express an offer and acceptance by email.",
        inputs: "A synthetic Ontario scenario and five statutory provisions as of November 27, 2026.",
        method: "The model applies section 19 to the facts. NorthWrit inserts the statutory passages. You assess six claims in CiteCheck.",
        scope: "research@2 · Local Ollama Qwen2.5 3B",
        output: "A private memo. Approval shares it with the Matter and enables the Folio handoff.",
        href: path + "/agents?starter=memo",
    });
    return <section aria-label={skills ? "Skills" : "My Agents"} className="grid min-w-0 gap-4 md:grid-cols-2">
        {starters.map(({ name, icon: Icon, skill, purpose, inputs, method, scope, output, href }) =>
            <GlassCardUI key={name}><article className="flex h-full min-w-0 flex-col gap-4 p-5 text-sm [overflow-wrap:anywhere]">
                <div className="flex items-center gap-3">
                    <Icon aria-hidden="true" className="size-5 shrink-0" />
                    <h2 className="text-lg font-medium">{skills ? skill : name}</h2>
                </div>
                <p>{skills ? method : purpose}</p>
                <dl className="space-y-3">
                    <div><dt className="font-medium">Required inputs</dt><dd className="text-muted-foreground">{inputs}</dd></div>
                    <div><dt className="font-medium">{skills ? "Execution" : "Result"}</dt>
                        <dd className="text-muted-foreground">{skills ? scope : output}</dd></div>
                </dl>
                <Link className="mt-auto w-fit font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                    href={href}>{skills ? "Use in" : "Start"} {name}</Link>
            </article></GlassCardUI>)}
    </section>;
}

export function ProjectAgents({ view = "runs", runId, starter, contract, sourceId }: AgentSelection) {
    const { projectId, project, projectLoading, canDo } = useProjectWorkspace();
    const router = useRouter();
    const path = `/projects/${encodeURIComponent(projectId)}`;
    const allowed = project?.id === projectId && canDo("content.edit");
    const research = Boolean(project?.research_drafting_enabled);
    const unavailable = !allowed || (runId !== undefined && !research) ||
        (starter !== undefined && (starter !== "memo" || !research));
    const selected = starter ? "catalog" : view;
    return <>
        <ProjectSectionToolbar />
        <section aria-label="Matter agents" className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
            <div className="mx-auto max-w-5xl space-y-5">
                <header>
                    <h1 className="text-xl font-medium text-foreground">Agents</h1>
                    <p className="mt-1 text-sm text-muted-foreground">Runs are private until you choose to share a result with this Matter.</p>
                </header>
                {projectLoading ? <p role="status">Loading agents…</p> : unavailable
                    ? <p role="status">No agents are available for this selection.</p> : <>
                        <nav aria-label="Agent workspace" className="flex flex-wrap gap-2">
                            {(Object.keys(views) as View[]).map(key => <Link key={key}
                                className="rounded-full px-4 py-2 text-sm hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-app-surface-active aria-[current=page]:font-medium"
                                aria-current={selected === key ? "page" : undefined}
                                href={path + "/agents" + (key === "runs" ? "" : "?view=" + key)}>{views[key]}</Link>)}
                        </nav>
                        {contract ? <GlassCardUI><div className="space-y-3 p-5">
                            <h2 className="text-lg font-medium">Contract Review</h2>
                            <NoticeRuns workspace key={JSON.stringify([projectId, contract])} projectId={projectId} productId={contract.product}
                                versionId={contract.version} selected={contract.id} disabled={false}
                                onSelect={() => router.push(path + "/agents")} onOpenReport={id => router.push(path + "/drafts?product=" + encodeURIComponent(id))} />
                        </div></GlassCardUI> : runId || starter ? <MemoAgent key={JSON.stringify([projectId, runId])}
                            projectId={projectId} id={runId} agents /> : view === "catalog" || view === "skills"
                            ? <>
                                <Starters path={path} research={research} skills={view === "skills"} />
                                {view === "catalog" && <AgentBuilder key={projectId} projectId={projectId} catalog />}
                            </> : view === "builder"
                            ? <AgentBuilder key={JSON.stringify([projectId, sourceId])} projectId={projectId} sourceId={sourceId} />
                            : <AgentRuns key={JSON.stringify([projectId, view, research])} projectId={projectId} approvals={view === "approvals"} />}
                    </>}
            </div>
        </section>
    </>;
}
