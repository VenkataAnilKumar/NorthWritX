import { GlassCardUI } from "@northwrit/ui";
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

export function PassageCard({ passage, children }: { passage: ResearchPassage; children?: React.ReactNode }) {
    const provenance = passage.source_type === "ontario_statute" ? passage.provenance : undefined;
    return (
        <GlassCardUI>
            <article className="space-y-3 p-5">
                <div>
                    <h2 className="font-medium text-foreground">{passage.title}</h2>
                    {provenance ? <p className="text-sm text-muted-foreground">
                        Ontario legislation · {provenance.section_label} · {passage.effective_from} to {provenance.currency_date}
                    </p> : <p className="text-sm text-muted-foreground">Ontario · {passage.section_id} · version effective {passage.effective_from}</p>}
                </div>
                <blockquote className="whitespace-pre-line border-l border-border pl-4 text-sm leading-relaxed">{passage.text}</blockquote>
                {provenance && <footer className="space-y-1 text-sm text-muted-foreground">
                    <p>{provenance.copyright_notice} {provenance.version_notice}</p>
                    <a className="underline underline-offset-4" href={provenance.canonical_url}>Ontario e-Laws source</a>
                </footer>}
                {children}
            </article>
        </GlassCardUI>
    );
}
