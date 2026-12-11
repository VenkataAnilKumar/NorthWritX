import { ProjectResearch } from "@/app/components/projects/ProjectResearch";

export default async function MatterResearchPage({
    searchParams,
}: {
    searchParams: Promise<{ version?: string | string[]; section?: string | string[] }>;
}) {
    const { version, section } = await searchParams;
    const citation = typeof version === "string" && typeof section === "string" ? { version, section } : undefined;
    return <ProjectResearch citation={citation} />;
}
