"use client";

import { MemoAgent } from "./MemoAgent";
import { ProjectSectionToolbar, useProjectWorkspace } from "./ProjectWorkspace";

export function ProjectAgents({ runId }: { runId?: string }) {
    const { projectId, project, projectLoading, canDo } = useProjectWorkspace();
    const allowed = project?.id === projectId && project.research_drafting_enabled && canDo("content.edit");
    return <>
        <ProjectSectionToolbar />
        <section aria-label="Matter agents" className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
            <div className="mx-auto max-w-5xl space-y-5">
                <header>
                    <h1 className="text-xl font-medium text-foreground">Agents</h1>
                    <p className="mt-1 text-sm text-muted-foreground">Your runs are private. Approving a memo shares it with this Matter.</p>
                </header>
                {projectLoading ? <p role="status">Loading agents…</p> : allowed
                    ? <MemoAgent key={JSON.stringify([projectId, runId])} projectId={projectId} id={runId} agents />
                    : <p role="status">No agents are available for this Matter and account.</p>}
            </div>
        </section>
    </>;
}
