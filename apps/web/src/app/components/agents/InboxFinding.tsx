"use client";

import { useEffect, useRef, useState } from "react";
import type { LibraryRun, NoticeRun } from "@northwrit/contracts";
import { noticeRunApi } from "@/app/lib/northwritApi";
import { daysLabel, NoticeComparison, NoticeEvidence } from "./NoticeComparison";

type Finding = NonNullable<NoticeRun["finding"]>;
type Result = { row: LibraryRun; finding: Finding; revision: number; attempt: number };

export function InboxFinding({ row }: { row: LibraryRun }) {
    const [result, setResult] = useState<Result>();
    const [failure, setFailure] = useState<{ row: LibraryRun; attempt: number }>();
    const [open, setOpen] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [width, setWidth] = useState(520);
    const panel = useRef<HTMLDialogElement>(null);

    // A fresh library response, including a background poll, invalidates the prior read.
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout>;
        function block() {
            if (signal.aborted) return;
            setResult(undefined);
            setFailure({ row, attempt });
        }
        noticeRunApi(row.project_id, row.product_id!, row.version_id!).read(row.id, signal).then(run => {
            if (signal.aborted) return;
            const until = Math.min(Date.parse(row.review_until!), Date.parse(run.review_until!));
            if (run.id !== row.id || run.status !== "review" || !run.current_scope || run.expired ||
                !run.checkpoint || !run.report || !run.finding || !(until > Date.now())) return block();
            setResult({ row, finding: run.finding, revision: run.revision, attempt });
            timer = setTimeout(block, until - Date.now());
        }).catch(block);
        return () => { controller.abort(); clearTimeout(timer); };
    }, [row, attempt]);

    const failed = failure?.row === row && failure.attempt === attempt;
    const current = result?.row === row && result.attempt === attempt ? result : undefined;

    useEffect(() => {
        if (failed && panel.current?.open) panel.current.close();
    }, [failed]);

    const finding = current?.finding;
    const change = finding ? finding.amendment.days - finding.original.days : 0;
    return <div className="space-y-3 px-5 pb-5 text-sm [overflow-wrap:anywhere] @xl:px-7">
        {current && finding ? <>
            <p className="text-muted-foreground">Private finding · Review revision {current.revision}</p>
            <NoticeComparison original={finding.original.days} amended={finding.amendment.days}
                ceiling={finding.rule.ceiling_days} excess={finding.excess_days} />
            <p>{change === 0 ? "The notice period is unchanged."
                : `The amendment ${change > 0 ? "increases" : "reduces"} the notice period by ${daysLabel(Math.abs(change))}.`}</p>
            {finding.missing_schedule && <p>Reported missing schedule · {finding.missing_schedule}</p>}
        </> : failed ? <>
            <p role="alert">The evidence could not be verified. Check the review deadline and source access in the Matter.</p>
            <button type="button" className="agent-chip" onClick={() => setAttempt(n => n + 1)}>Retry evidence</button>
        </> : <p role="status">Checking the review and its sources…</p>}
        {!failed && <button type="button" className="agent-chip" aria-haspopup="dialog"
            aria-disabled={!current} onClick={() => {
                if (!current) return;
                // Check access again before revealing quotes, even between library polls.
                setAttempt(n => n + 1);
                setOpen(true);
                panel.current?.showModal();
            }}>Inspect passages</button>}
        <dialog ref={panel} onClose={() => setOpen(false)} aria-label="Review evidence" style={{ width }}
            className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh max-w-full overflow-y-auto bg-[var(--workspace-reading)] p-5 text-inherit shadow-xl backdrop:bg-black/30 sm:p-7">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-serif text-2xl">Review evidence</h3>
                <button type="button" className="agent-chip" onClick={() => panel.current?.close()}>Close evidence</button>
            </div>
            <label className="mb-5 hidden items-center gap-3 text-muted-foreground md:flex">
                Panel width
                <input className="accent-[var(--workspace-accent)]" type="range" min={380} max={740} step={20} value={width}
                    onChange={event => setWidth(Number(event.target.value))} />
            </label>
            {!current && <p role="status">Verifying passages…</p>}
            {open && current && finding && <>
                <p className="mb-3">{row.matter} · Review revision {current.revision}</p>
                <NoticeEvidence finding={finding} expanded />
            </>}
        </dialog>
    </div>;
}
