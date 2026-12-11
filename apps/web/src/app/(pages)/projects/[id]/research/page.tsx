import { ProjectResearch } from "@/app/components/projects/ProjectResearch";

export default async function MatterResearchPage({
    searchParams,
}: {
    searchParams: Promise<{ version?: string | string[]; section?: string | string[]; memo?: string | string[] }>;
}) {
    const { version, section, memo } = await searchParams;
    const citation = typeof version === "string" && typeof section === "string" ? { version, section } : undefined;
    return <ProjectResearch citation={citation} memoId={typeof memo === "string" ? memo : undefined} />;
}
