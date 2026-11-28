"use client";

import { useEffect, useMemo, useState } from "react";
import type { WorkProductReadResponse, WorkProductVersionSummary } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { readWorkProduct } from "@/app/lib/northwritApi";
import { diffWords } from "@/app/lib/wordDiff";

const fields = [["title", "Title"], ["body", "Draft text"], ["scope", "Scope"], ["assumptions", "Assumptions"]] as const;

export function DraftRevisionComparison({ projectId, draftId, selectedVersionId, versions }: {
    projectId: string;
    draftId: string;
    selectedVersionId: string;
    versions: WorkProductVersionSummary[];
}) {
    const [targetId, setTargetId] = useState("");
    const alternatives = versions.filter(version => version.id !== selectedVersionId);
    if (!alternatives.length) return null;
    const target = alternatives.find(version => version.id === targetId);
    return <div className="space-y-3 rounded-xl bg-app-surface p-3">
        <FieldLabel htmlFor="draft-comparison-revision">Compare with revision</FieldLabel>
        <select id="draft-comparison-revision" className={`${FORM_CONTROL_GLASS_CLASS} h-10 w-full min-w-0`}
            value={target?.id ?? ""} onChange={event => setTargetId(event.target.value)}>
            <option value="">Choose a saved revision</option>
            {alternatives.map(version => <option key={version.id} value={version.id}>Revision {version.revision}</option>)}
        </select>
        {target && <RevisionComparison key={target.id} projectId={projectId} draftId={draftId} selectedId={selectedVersionId} targetId={target.id} />}
    </div>;
}

function RevisionComparison({ projectId, draftId, selectedId, targetId }: {
    projectId: string;
    draftId: string;
    selectedId: string;
    targetId: string;
}) {
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<{ older: WorkProductReadResponse; newer: WorkProductReadResponse } | "failed" | null>(null);
    useEffect(() => {
        let active = true;
        async function load() {
            try {
                const [selected, target] = await Promise.all([
                    readWorkProduct(projectId, draftId, selectedId), readWorkProduct(projectId, draftId, targetId),
                ]);
                if (!active) return;
                const [older, newer] = selected.version.revision < target.version.revision ? [selected, target] : [target, selected];
                setResult({ older, newer });
            } catch {
                if (active) setResult("failed");
            }
        }
        void load();
        return () => { active = false; };
    }, [projectId, draftId, selectedId, targetId, attempt]);

    const changes = useMemo(() => {
        if (!result || result === "failed") return [];
        return fields.flatMap(([field, label]) => result.older.version[field] === result.newer.version[field]
            ? [] : [{ field, label, segments: diffWords(result.older.version[field], result.newer.version[field]) }]);
    }, [result]);

    if (!result) return <p role="status" className="text-sm text-muted-foreground">Loading saved revisions…</p>;
    if (result === "failed") return <div className="space-y-2">
        <p role="status" className="text-sm text-muted-foreground">One or both saved revisions are unavailable.</p>
        <PillButtonUI tone="white" size="sm" onClick={() => { setResult(null); setAttempt(value => value + 1); }}>Retry comparison</PillButtonUI>
    </div>;

    const { older, newer } = result;
    const sourceIdentity = (read: WorkProductReadResponse) => read.version.sources.map(source =>
        [source.document_id, source.version_id, source.content_sha256, source.locator ?? ""]);
    const sourcesChanged = JSON.stringify(sourceIdentity(older)) !== JSON.stringify(sourceIdentity(newer));
    return <section aria-label="Revision comparison" className="min-w-0 space-y-3 text-sm">
        <h4 className="font-medium">Revision {older.version.revision} to revision {newer.version.revision}</h4>
        {(older.evidence_status !== "current" || newer.evidence_status !== "current") &&
            <p role="status" className="text-muted-foreground">One or more saved source versions have changed or are unavailable.</p>}
        {!changes.length && !sourcesChanged && <p className="text-muted-foreground">These saved revisions have the same text and source references.</p>}
        {changes.map(({ field, label, segments }) => <div key={field} className="space-y-1">
            <h5 className="font-medium">{label}</h5>
            <p className="whitespace-pre-wrap rounded-lg bg-app-background p-3 [overflow-wrap:anywhere]">
                {segments.map(({ type, text }, index) => type === "removed"
                    ? <del key={index} className="rounded-sm bg-destructive/10 text-destructive"><span className="sr-only">Removed: </span>{text}</del>
                    : type === "added"
                        ? <ins key={index} className="rounded-sm bg-primary/10 font-medium"><span className="sr-only">Added: </span>{text}</ins>
                        : <span key={index}>{text}</span>)}
            </p>
        </div>)}
        {sourcesChanged && <div className="space-y-2">
            <h5 className="font-medium">Source references changed</h5>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">{[older, newer].map(read => <div key={read.version.id} className="min-w-0 rounded-lg bg-app-background p-3">
                <p className="font-medium">Revision {read.version.revision}</p>
                {read.version.sources.length ? <ul className="mt-1 space-y-1 [overflow-wrap:anywhere]">
                    {read.version.sources.map((source, index) => <li key={`${source.version_id}:${index}`} title={source.version_id}>
                        {source.filename} · {source.version_number == null ? source.version_id : `Version ${source.version_number}`}{source.locator ? ` · ${source.locator}` : ""}
                    </li>)}
                </ul> : <p className="text-muted-foreground">No source references</p>}
            </div>)}</div>
        </div>}
    </section>;
}
