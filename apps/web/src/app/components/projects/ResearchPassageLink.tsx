import Link from "next/link";
import type { ResearchPassage } from "@northwrit/contracts";

export function researchPath(projectId: string) {
    return `/projects/${encodeURIComponent(projectId)}/research`;
}

export function PassageLink({ projectId, passage, memoId }: {
    projectId: string; passage: ResearchPassage; memoId?: string;
}) {
    return <Link className="text-sm underline underline-offset-4" href={{
        pathname: researchPath(projectId),
        query: { version: passage.version_id, section: passage.section_id, digest: passage.content_sha256,
            ...(memoId && { returnMemo: memoId }) },
    }}>{passage.source_type === "ontario_statute" ? `Open exact passage for ${passage.provenance.section_label}` : "Open exact passage"}</Link>;
}
