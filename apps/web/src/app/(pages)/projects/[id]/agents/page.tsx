import type { Metadata } from "next";
import { ProjectAgents } from "@/app/components/projects/ProjectAgents";

export const metadata: Metadata = { title: "Matter Agents | NorthWrit" };

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function identifier(value: unknown): value is string {
    return typeof value === "string" && uuid.test(value);
}

export default async function MatterAgentsPage({ searchParams }: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const { run, notice, product, version, view, starter, source } = await searchParams;
    if (notice !== undefined || product !== undefined || version !== undefined) {
        if (identifier(notice) && identifier(product) && identifier(version))
            return <ProjectAgents contract={{ id: notice, product, version }} />;
        return <ProjectAgents starter="invalid" />;
    }
    if (run !== undefined) return identifier(run) ? <ProjectAgents runId={run} /> : <ProjectAgents starter="invalid" />;
    if (starter !== undefined) return <ProjectAgents starter={typeof starter === "string" ? starter : "invalid"} />;
    if (view === "builder") return source === undefined || identifier(source)
        ? <ProjectAgents view="builder" sourceId={source} /> : <ProjectAgents starter="invalid" />;
    return <ProjectAgents view={view === "catalog" || view === "skills" || view === "approvals" ? view : "runs"} />;
}
