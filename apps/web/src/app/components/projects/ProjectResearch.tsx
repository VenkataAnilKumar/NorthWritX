"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ResearchMemo, ResearchMemoPage, ResearchPassage, ResearchSourceResult } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { FieldLabel, FormTextInput, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { listResearchMemos, listResearchPassages, NorthWritApiError, readResearchMemo, readResearchPassage, saveResearchMemo, startResearchRun } from "@/app/lib/northwritApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ProjectSectionToolbar, useProjectWorkspace } from "./ProjectWorkspace";
import { ResearchCiteCheck } from "./ResearchCiteCheck";
import { MemoAgent } from "./MemoAgent";
import { ResearchRunHistory, ResearchRunView } from "./ResearchRuns";
import { PassageCard, PassageLink, researchPath } from "./ResearchPassageLink";

type Citation = { version: string; section: string; digest?: string; returnMemo?: string };

export function ProjectResearch({ draftId, citation, memoId, reviseId, runId }: { draftId?: string; runId?: string; citation?: Citation; memoId?: string; reviseId?: string }) {
    const { project, projectId, projectLoading, canDo } = useProjectWorkspace();
    const collection = project?.id === projectId ? project.research_ontario_collection : undefined;
    const fixtureEnabled = project?.id === projectId && project.research_fixture_enabled;
    const sourceId = collection?.source_id ?? (fixtureEnabled ? "synthetic-electronic-agreement" : undefined);
    return (
        <>
            <ProjectSectionToolbar />
            <section aria-label="Matter research" className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
                <div className="mx-auto max-w-5xl space-y-5">
                    <header>
                        <h1 className="text-xl font-medium text-foreground">Research</h1>
                        {collection && <p className="mt-1 text-sm text-muted-foreground">
                            Fixed collection of English provisions on electronic contracts from {collection.title}. Coverage from {collection.coverage_from} through {collection.coverage_through}.
                        </p>}
                        {fixtureEnabled && <p className="mt-1 text-sm text-muted-foreground">Synthetic practice collection for Ontario. Fixture coverage runs from January 2024 through December 2025.</p>}
                    </header>
                    {!projectLoading && collection && project?.research_drafting_enabled && canDo("content.edit") &&
                        !memoId && !runId && !citation && !reviseId &&
                        <MemoAgent key={JSON.stringify([projectId, draftId])} projectId={projectId} id={draftId} />}
                    {projectLoading ? <p role="status">Loading research…</p>
                        : !sourceId ? <p role="status">Research is unavailable for this Matter.</p>
                        : draftId ? (project?.research_drafting_enabled && canDo("content.edit") ? null :
                            <p role="status">Memo drafting is unavailable.</p>)
                        : runId ? canDo("content.edit")
                            ? <ResearchRunView key={`${projectId}:${runId}`} projectId={projectId} id={runId} />
                            : <p role="status">Opening a run requires Matter editor access.</p>
                        : memoId ? <SavedMemo key={`${projectId}:${memoId}`} projectId={projectId} id={memoId} canSave={canDo("content.edit")} />
                        : citation ? <PinnedPassage key={JSON.stringify([projectId, citation.version, citation.section, citation.digest])} projectId={projectId} citation={citation} />
                        : reviseId ? canDo("content.edit")
                            ? <SuccessorLookup key={`${projectId}:${reviseId}`} projectId={projectId} memoId={reviseId} sourceId={sourceId} fixedCollection={Boolean(collection)} />
                            : <p role="status">Creating a successor requires Matter editor access.</p>
                        : <SourceLookup key={`${projectId}:${sourceId}:${project?.access_role}`} projectId={projectId}
                            sourceId={sourceId} fixedCollection={Boolean(collection)} canSave={canDo("content.edit")} />}
                </div>
            </section>
        </>
    );
}

function SuccessorLookup({ projectId, memoId, sourceId, fixedCollection }: {
    projectId: string; memoId: string; sourceId: string; fixedCollection: boolean;
}) {
    const load = useCallback((signal: AbortSignal) => readResearchMemo(projectId, memoId, signal), [projectId, memoId]);
    const state = useMemoRead<ResearchMemo>(load, "open the predecessor memo");
    if (!state) return <p role="status">Loading predecessor memo…</p>;
    if (state === "unavailable" || state.value.passage.source_id !== sourceId)
        return <p role="status">The predecessor memo is unavailable for this collection.</p>;
    return <SourceLookup projectId={projectId} sourceId={sourceId} fixedCollection={fixedCollection} canSave predecessor={state.value} />;
}

function SourceLookup({ projectId, sourceId, fixedCollection, canSave, predecessor }: {
    projectId: string; sourceId: string; fixedCollection: boolean; canSave: boolean; predecessor?: ResearchMemo;
}) {
    const [date, setDate] = useState(predecessor?.as_of ?? "");
    const [question, setQuestion] = useState(predecessor?.question ?? "");
    const [jurisdiction, setJurisdiction] = useState("CA-ON");
    const [result, setResult] = useState<ResearchSourceResult>();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [draftDirty, setDraftDirty] = useState(false);
    const pending = useRef<AbortController | null>(null);
    const sameDate = date === predecessor?.as_of;

    useEffect(() => () => pending.current?.abort(), []);

    async function loadPassages(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending.current || !date || sameDate || !question.trim() || draftDirty) return;
        const controller = new AbortController();
        pending.current = controller;
        setResult(undefined);
        setFailed(false);
        setBusy(true);
        try {
            const next = await listResearchPassages(projectId, {
                jurisdiction,
                source_id: sourceId,
                as_of: date,
            }, controller.signal);
            if (!controller.signal.aborted) setResult(next);
        } catch (error) {
            if (!controller.signal.aborted) {
                setFailed(true);
                notifyError(error, { action: "load research passages", operation: "research.read" });
            }
        } finally {
            pending.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    }

    function resetResult() {
        setResult(undefined);
        setFailed(false);
    }

    return (
        <>
            {predecessor && <p className="text-sm text-muted-foreground">
                Choose a new as-of date to start a successor to the memo dated {predecessor.as_of}.{" "}
                <Link className="underline underline-offset-4" href={{ pathname: researchPath(projectId), query: { memo: predecessor.id } }}>
                    Open predecessor memo
                </Link>
            </p>}
            <GlassCardUI>
                <form onSubmit={loadPassages} className="grid gap-4 p-5 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                        <FieldLabel htmlFor="research-question">Research question</FieldLabel>
                        <FormTextInput id="research-question" required maxLength={1000} value={question}
                            aria-describedby={fixedCollection ? "research-question-purpose" : undefined}
                            disabled={busy || draftDirty} onChange={event => { setQuestion(event.target.value); resetResult(); }} />
                        {fixedCollection && <p id="research-question-purpose" className="mt-1 text-sm text-muted-foreground">
                            The question is saved with the memo. Jurisdiction and date determine which provisions are shown.
                        </p>}
                    </div>
                    <div>
                        <FieldLabel htmlFor="research-jurisdiction">Jurisdiction</FieldLabel>
                        <select id="research-jurisdiction" className={`${FORM_CONTROL_GLASS_CLASS} h-10`} value={jurisdiction}
                            disabled={busy || draftDirty} onChange={event => { setJurisdiction(event.target.value); resetResult(); }}>
                            <option value="CA-ON">Ontario</option>
                            <option value="CA-FED">Federal</option>
                        </select>
                    </div>
                    <div>
                        <FieldLabel htmlFor="research-date">As-of date</FieldLabel>
                        <FormTextInput id="research-date" type="date" required value={date} disabled={busy || draftDirty}
                            onChange={event => {
                                if (draftDirty) return;
                                setDate(event.target.value);
                                resetResult();
                            }} />
                    </div>
                    <div className="sm:col-span-2">
                        <PillButtonUI type="submit" tone="white" disabled={busy || draftDirty || sameDate || !question.trim()}>
                            {fixedCollection ? "Open electronic contract provisions" : "Find passage"}
                        </PillButtonUI>
                    </div>
                </form>
            </GlassCardUI>
            {draftDirty && <p className="text-sm text-muted-foreground">Save or discard the draft memo before changing the research scope.</p>}
            {busy && <p role="status">Finding the source version…</p>}
            {failed && <p role="status">Could not load the passage. Try again.</p>}
            {result?.status === "out_of_scope" && <p role="status">The selected collection only covers Ontario. It contains no federal sources.</p>}
            {result?.status === "unavailable_version" && <p role="status">No source version is available for that date.</p>}
            {result?.status === "available" && result.passages.map(passage => (
                <PassageCard key={`${passage.version_id}:${passage.section_id}`} passage={passage}>
                    <PassageLink projectId={projectId} passage={passage} />
                </PassageCard>
            ))}
            {canSave && result?.status === "available" && result.passages[0] &&
                <MemoForm projectId={projectId} question={question} asOf={date} passages={result.passages}
                    predecessorId={predecessor?.id} onDirtyChange={setDraftDirty} />}
            {canSave && !predecessor && !draftDirty && <ResearchRunHistory projectId={projectId} />}
            <MemoList projectId={projectId} />
        </>
    );
}

function PinnedPassage({ projectId, citation }: { projectId: string; citation: Citation }) {
    const [state, setState] = useState<ResearchPassage | "unavailable">();
    const { version, section, digest, returnMemo } = citation;
    useEffect(() => {
        const controller = new AbortController();
        void readResearchPassage(projectId, version, section, controller.signal, digest).then(passage => {
            if (!controller.signal.aborted) setState(passage);
        }).catch(error => {
            if (!controller.signal.aborted) {
                setState("unavailable");
                if (!(error instanceof NorthWritApiError && error.status === 404))
                    notifyError(error, { action: "open a cited research passage", operation: "research.read" });
            }
        });
        return () => controller.abort();
    }, [projectId, version, section, digest]);

    return (
        <>
            <Link className="text-sm underline underline-offset-4" href={{
                pathname: researchPath(projectId), query: returnMemo ? { memo: returnMemo } : {},
            }}>{returnMemo ? "Back to saved memo" : "Back to source lookup"}</Link>
            {!state ? <p role="status">Loading the cited passage…</p>
                : state === "unavailable" ? <p role="status">The cited passage is unavailable.</p>
                : <PassageCard passage={state} />}
        </>
    );
}

function MemoForm({ projectId, question, asOf, passages, predecessorId, onDirtyChange }: {
    projectId: string; question: string; asOf: string; passages: ResearchPassage[];
    predecessorId?: string; onDirtyChange: (dirty: boolean) => void;
}) {
    const [passage] = passages;
    const router = useRouter();
    const [finding, setFinding] = useState("");
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const [saving, setSaving] = useState<"run" | "memo">();
    const busy = saving !== undefined;
    const requestId = useRef<string | null>(null);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);

    async function save(checkSources: boolean) {
        if (pending.current || !question.trim() || !finding.trim()) return;
        const controller = new AbortController();
        pending.current = controller;
        setSaving(checkSources ? "run" : "memo");
        requestId.current ??= crypto.randomUUID();
        try {
            if (checkSources) {
                const run = await startResearchRun(projectId, {
                    id: requestId.current, question, finding, as_of: asOf, version_id: passage.version_id,
                    evidence: passages.map(({ source_id, version_id, section_id, content_sha256 }) =>
                        ({ source_id, version_id, section_id, content_sha256 })),
                }, controller.signal);
                if (!controller.signal.aborted) router.push(`${researchPath(projectId)}?run=${run.id}`);
                return;
            }
            const memo = await saveResearchMemo(projectId, {
                id: requestId.current, question, finding, as_of: asOf,
                version_id: passage.version_id, section_id: passage.section_id,
                ...(predecessorId && { based_on_memo_id: predecessorId }),
            }, controller.signal);
            if (!controller.signal.aborted)
                router.push(`${researchPath(projectId)}?memo=${encodeURIComponent(memo.id)}`);
        } catch (error) {
            if (!controller.signal.aborted)
                notifyError(error, { action: checkSources ? "start the source check" : "save the research memo", operation: "research.save" });
        } finally {
            pending.current = null;
            if (!controller.signal.aborted) setSaving(undefined);
        }
    }

    return (
        <GlassCardUI>
            <form className="space-y-4 p-5" onSubmit={event => { event.preventDefault(); void save(false); }}>
                <h2 className="font-medium">Draft memo</h2>
                {passages.length > 1 && <p className="text-sm text-muted-foreground">
                    All {passages.length} displayed passages will be saved with this memo.
                </p>}
                <div>
                    <FieldLabel htmlFor="memo-finding">Finding</FieldLabel>
                    <textarea id="memo-finding" value={finding} maxLength={20000} required disabled={busy} rows={4}
                        className={`${FORM_CONTROL_GLASS_CLASS} py-2`}
                        onChange={event => {
                            requestId.current = null;
                            setFinding(event.target.value);
                            onDirtyChange(Boolean(event.target.value));
                        }} />
                </div>
                {!predecessorId && <p className="text-sm text-muted-foreground">
                    Check the {passages.length === 1 ? "passage" : "passages"} shown above for {asOf} before sharing.
                    The run stays private until you approve the memo for this Matter.
                </p>}
                <div className="flex flex-wrap gap-2">
                    {!predecessorId && <PillButtonUI type="button" tone="white" disabled={busy || !finding.trim() || !question.trim()}
                        onClick={() => void save(true)}>{saving === "run" ? "Starting…" : "Start source check"}</PillButtonUI>}
                    <PillButtonUI type="submit" tone="white" disabled={busy}>{saving === "memo" ? "Saving…" : "Save memo"}</PillButtonUI>
                    {finding && <PillButtonUI type="button" tone="white" disabled={busy}
                        onClick={() => setConfirmDiscard(true)}>Discard draft</PillButtonUI>}
                </div>
            </form>
            <ConfirmPopup open={confirmDiscard} title="Discard this draft memo?"
                message="Your unsaved finding will be cleared." confirmLabel="Discard draft"
                cancelLabel="Keep editing" confirmVariant="danger" confirmDisabled={busy} onCancel={() => setConfirmDiscard(false)}
                onConfirm={() => {
                    requestId.current = null;
                    setFinding("");
                    onDirtyChange(false);
                    setConfirmDiscard(false);
                }} />
        </GlassCardUI>
    );
}

function useMemoRead<T>(load: (signal: AbortSignal) => Promise<T>, action: string) {
    const [state, setState] = useState<{ value: T } | "unavailable">();
    useEffect(() => {
        const controller = new AbortController();
        void load(controller.signal).then(value => {
            if (!controller.signal.aborted) setState({ value });
        }).catch(error => {
            if (!controller.signal.aborted) {
                setState("unavailable");
                notifyError(error, { action, operation: "research.read" });
            }
        });
        return () => controller.abort();
    }, [action, load]);
    return state;
}

function MemoList({ projectId }: { projectId: string }) {
    const [cursors, setCursors] = useState<(string | null)[]>([null]);
    const before = cursors[cursors.length - 1];
    return (
        <section aria-label="Saved memos" className="space-y-2">
            <h2 className="font-medium">Saved memos</h2>
            <MemoListPage key={before ?? "first"} projectId={projectId} before={before}
                newer={cursors.length > 1 ? () => setCursors(current => current.slice(0, -1)) : undefined}
                older={cursor => setCursors(current => [...current, cursor])} />
        </section>
    );
}

function MemoListPage({ projectId, before, newer, older }: {
    projectId: string; before: string | null; newer?: () => void; older: (cursor: string) => void;
}) {
    const load = useCallback((signal: AbortSignal) => listResearchMemos(projectId, signal, before), [projectId, before]);
    const state = useMemoRead<ResearchMemoPage>(load, "load research memos");
    const nextCursor = state && state !== "unavailable" ? state.value.next_cursor : null;
    return (
        <>
            {!state ? <p role="status">Loading memos…</p>
                : state === "unavailable" ? <p role="status">Could not load memos.</p>
                : state.value.items.length === 0 ? <p className="text-sm text-muted-foreground">No saved memos.</p>
                : <ul className="space-y-2">{state.value.items.map(memo => (
                    <li key={memo.id} className="break-words">
                        <Link className="underline underline-offset-4" href={`${researchPath(projectId)}?memo=${encodeURIComponent(memo.id)}`}>{memo.question}</Link>
                    </li>
                ))}</ul>}
            {(newer || nextCursor) && <div className="flex flex-wrap gap-2">
                {newer && <PillButtonUI tone="white" onClick={newer}>Newer memos</PillButtonUI>}
                {nextCursor && <PillButtonUI tone="white" onClick={() => older(nextCursor)}>Older memos</PillButtonUI>}
            </div>}
        </>
    );
}

function SavedMemo({ projectId, id, canSave }: { projectId: string; id: string; canSave: boolean }) {
    const [reviewReload, setReviewReload] = useState(0);
    const [writeDenied, setWriteDenied] = useState(false);
    return <SavedMemoContent key={reviewReload} projectId={projectId} id={id} canSave={canSave && !writeDenied}
        revalidate={denied => {
            if (denied) setWriteDenied(true);
            setReviewReload(value => value + 1);
        }} />;
}

function SavedMemoContent({ projectId, id, canSave, revalidate }: {
    projectId: string; id: string; canSave: boolean; revalidate: (denied: boolean) => void;
}) {
    const load = useCallback((signal: AbortSignal) => readResearchMemo(projectId, id, signal), [projectId, id]);
    const state = useMemoRead<ResearchMemo>(load, "open a research memo");
    return (
        <>
            <Link className="text-sm underline underline-offset-4" href={researchPath(projectId)}>Back to research</Link>
            {!state ? <p role="status">Loading memo…</p>
                : state === "unavailable" ? <p role="status">The memo is unavailable.</p>
                : <article className="space-y-4">
                    <header>
                        <h2 className="break-words text-lg font-medium">{state.value.question}</h2>
                        <p className="text-sm text-muted-foreground">Ontario · As of {state.value.as_of} · {state.value.passage.source_type === "ontario_statute" ? "Ontario legislation" : "Synthetic fixture"}</p>
                        <div className="flex flex-wrap gap-3 text-sm">
                            {state.value.based_on_memo_id && <Link className="underline underline-offset-4" href={{
                                pathname: researchPath(projectId), query: { memo: state.value.based_on_memo_id },
                            }}>Open predecessor memo</Link>}
                            {canSave && <Link className="underline underline-offset-4" href={{
                                pathname: researchPath(projectId), query: { revise: id },
                            }}>Start memo for a new as-of date</Link>}
                        </div>
                    </header>
                    <p className="whitespace-pre-wrap break-words">{state.value.finding}</p>
                    {state.value.passage.source_type === "ontario_statute" &&
                        <ResearchCiteCheck projectId={projectId} memo={state.value} canSave={canSave} revalidate={revalidate} />}
                    {[state.value.passage, ...(state.value.passage.supporting_passages ?? [])].map(passage => (
                        state.value.unavailable_sections?.includes(passage.section_id)
                            ? <p key={passage.section_id} role="status">The cited passage is unavailable.</p>
                            : <PassageCard key={`${passage.version_id}:${passage.section_id}`} passage={passage}>
                                <PassageLink projectId={projectId} passage={passage} memoId={id} />
                            </PassageCard>
                    ))}
                </article>}
        </>
    );
}
