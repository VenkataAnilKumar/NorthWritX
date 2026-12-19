import { ProjectResearch } from "@/app/components/projects/ProjectResearch";

export default async function MatterResearchPage({
    searchParams,
}: {
    searchParams: Promise<{ version?: string | string[]; section?: string | string[]; digest?: string | string[];
        run?: string | string[]; memo?: string | string[]; returnMemo?: string | string[]; revise?: string | string[] }>;
}) {
    const { version, section, digest, run, memo, returnMemo, revise } = await searchParams;
    const citation = typeof version === "string" && typeof section === "string" ? {
        version, section, digest: typeof digest === "string" ? digest : undefined,
        returnMemo: typeof returnMemo === "string" ? returnMemo : undefined,
    } : undefined;
    return <ProjectResearch runId={typeof run === "string" ? run : undefined} citation={citation} memoId={typeof memo === "string" ? memo : undefined}
        reviseId={typeof revise === "string" ? revise : undefined} />;
}
