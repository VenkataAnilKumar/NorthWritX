"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ResearchPassage, ResearchSourceResult } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { listResearchPassages, readResearchPassage } from "@/app/lib/northwritApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ProjectSectionToolbar, useProjectWorkspace } from "./ProjectWorkspace";

type Citation = { version: string; section: string };

function researchPath(projectId: string) {
    return `/projects/${encodeURIComponent(projectId)}/research`;
}

export function ProjectResearch({ citation }: { citation?: Citation }) {
    const { project, projectId, projectLoading } = useProjectWorkspace();
    const enabled = project?.id === projectId && project.research_fixture_enabled;
    return (
        <>
            <ProjectSectionToolbar />
            <section aria-label="Matter research" className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
                <div className="mx-auto max-w-5xl space-y-5">
                    <header>
                        <h1 className="text-xl font-medium text-foreground">Research</h1>
                        {enabled && <p className="mt-1 text-sm text-muted-foreground">Synthetic practice collection for Ontario. Fixture coverage runs from January 2024 through December 2025.</p>}
                    </header>
                    {projectLoading ? <p role="status">Loading research…</p>
                        : !enabled ? <p role="status">Research is unavailable for this Matter.</p>
                        : citation ? <PinnedPassage key={JSON.stringify([projectId, citation.version, citation.section])} projectId={projectId} citation={citation} />
                        : <SourceLookup key={projectId} projectId={projectId} />}
                </div>
            </section>
        </>
    );
}

function SourceLookup({ projectId }: { projectId: string }) {
    const [date, setDate] = useState("");
    const [result, setResult] = useState<ResearchSourceResult>();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const pending = useRef<AbortController | null>(null);

    useEffect(() => () => pending.current?.abort(), []);

    async function search(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending.current || !date) return;
        const controller = new AbortController();
        pending.current = controller;
        setResult(undefined);
        setFailed(false);
        setBusy(true);
        try {
            const next = await listResearchPassages(projectId, {
                jurisdiction: "CA-ON",
                source_id: "synthetic-electronic-agreement",
                as_of: date,
            }, controller.signal);
            if (!controller.signal.aborted) setResult(next);
        } catch (error) {
            if (!controller.signal.aborted) {
                setFailed(true);
                notifyError(error, { action: "find a research passage", operation: "research.read" });
            }
        } finally {
            pending.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    }

    return (
        <>
            <GlassCardUI>
                <form onSubmit={search} className="flex flex-wrap items-end gap-4 p-5">
                    <div>
                        <FieldLabel htmlFor="research-date">As-of date</FieldLabel>
                        <FormTextInput id="research-date" type="date" required value={date} disabled={busy}
                            onChange={event => {
                                setDate(event.target.value);
                                setResult(undefined);
                                setFailed(false);
                            }} />
                    </div>
                    <PillButtonUI type="submit" tone="white" disabled={busy}>Find passage</PillButtonUI>
                </form>
            </GlassCardUI>
            {busy && <p role="status">Finding the source version…</p>}
            {failed && <p role="status">Could not load the passage. Try again.</p>}
            {result?.status === "out_of_scope" && <p role="status">This source is outside the selected collection.</p>}
            {result?.status === "unavailable_version" && <p role="status">No source version is available for that date.</p>}
            {result?.status === "available" && result.passages.map(passage => (
                <PassageCard key={`${passage.version_id}:${passage.section_id}`} passage={passage}>
                    <Link className="text-sm underline underline-offset-4" href={{
                        pathname: researchPath(projectId),
                        query: { version: passage.version_id, section: passage.section_id },
                    }}>Open exact passage</Link>
                </PassageCard>
            ))}
        </>
    );
}

function PinnedPassage({ projectId, citation }: { projectId: string; citation: Citation }) {
    const [state, setState] = useState<ResearchPassage | "unavailable">();
    const { version, section } = citation;
    useEffect(() => {
        const controller = new AbortController();
        void readResearchPassage(projectId, version, section, controller.signal).then(passage => {
            if (!controller.signal.aborted) setState(passage);
        }).catch(error => {
            if (!controller.signal.aborted) {
                setState("unavailable");
                notifyError(error, { action: "open a cited research passage", operation: "research.read" });
            }
        });
        return () => controller.abort();
    }, [projectId, version, section]);

    return (
        <>
            <Link className="text-sm underline underline-offset-4" href={researchPath(projectId)}>Back to source lookup</Link>
            {!state ? <p role="status">Loading the cited passage…</p>
                : state === "unavailable" ? <p role="status">The cited passage is unavailable.</p>
                : <PassageCard passage={state} />}
        </>
    );
}

function PassageCard({ passage, children }: { passage: ResearchPassage; children?: React.ReactNode }) {
    return (
        <GlassCardUI>
            <article className="space-y-3 p-5">
                <div>
                    <h2 className="font-medium text-foreground">{passage.title}</h2>
                    <p className="text-sm text-muted-foreground">Ontario · {passage.section_id} · version effective {passage.effective_from}</p>
                </div>
                <blockquote className="border-l border-border pl-4 text-sm leading-relaxed">{passage.text}</blockquote>
                {children}
            </article>
        </GlassCardUI>
    );
}
