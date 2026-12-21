import { ProjectAgents } from "@/app/components/projects/ProjectAgents";

export default async function MatterAgentsPage({ searchParams }: {
    searchParams: Promise<{ run?: string | string[] }>;
}) {
    const { run } = await searchParams;
    return <ProjectAgents runId={typeof run === "string" ? run : undefined} />;
}
