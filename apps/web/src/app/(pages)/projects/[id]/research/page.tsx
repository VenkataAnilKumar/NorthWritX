import { ProjectResearch } from "@/app/components/projects/ProjectResearch";

export default async function MatterResearchPage({
    searchParams,
}: {
    searchParams: Promise<{ version?: string | string[]; section?: string | string[]; digest?: string | string[]; memo?: string | string[] }>;
}) {
    const { version, section, digest, memo } = await searchParams;
    const citation = typeof version === "string" && typeof section === "string" ? { version, section, digest: typeof digest === "string" ? digest : undefined } : undefined;
    return <ProjectResearch citation={citation} memoId={typeof memo === "string" ? memo : undefined} />;
}
