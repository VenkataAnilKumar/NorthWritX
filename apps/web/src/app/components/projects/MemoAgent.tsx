"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { MemoClaimCheck, MemoDraftDecision, MemoDraftIndex, MemoDraftRun } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { memoAgentApi } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { PassageCard, PassageLink, researchPath } from "./ResearchPassageLink";

const events: Record<string, string> = {
    retrieved: "Retrieved five provisions", sources_approved: "Sources approved", checking: "Worker started",
    preparing: "Checking permissions", inference: "Local inference started", drafted: "First draft prepared",
    assessed: "CiteCheck recorded", changes_requested: "Changes requested", revised: "Revision submitted",
    folio_created: "Folio draft created", approved: "Approved and saved", reopened: "Review reopened", cancelled: "Stopped",
    denied: "Access or model permission changed", source_changed: "The five pinned provisions are no longer available together",
    assessment_changed: "The saved memo or its assessments changed", unavailable: "Local inference unavailable",
    invalid_output: "Invalid model response", expired: "Time limit reached", worker_failed: "Worker interrupted",
};

function pending(run: MemoDraftRun) {
    return run.status === "queued" || run.status === "running";
}

function folioPath(projectId: string, product: string) {
    return `/projects/${encodeURIComponent(projectId)}/drafts?product=${encodeURIComponent(product)}`;
}

export function MemoAgent({ projectId, id, agents = false }: { projectId: string; id?: string; agents?: boolean }) {
    const router = useRouter();
    const [state, setState] = useState<MemoDraftIndex | MemoDraftRun>();
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const active = useRef<AbortController | null>(null);
    const locked = useRef(false);
    const [reload, setReload] = useState(0);
    const agentPath = `/projects/${encodeURIComponent(projectId)}/agents`;
    const path = agents ? agentPath : researchPath(projectId);
    const runPath = path + (agents ? "?run=" : "?draft=");
    const otherView = agents ? researchPath(projectId) + "?draft=" : agentPath + "?run=";
    const polling = state && "status" in state && pending(state);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        active.current = controller;
        let timer: ReturnType<typeof setTimeout>;
        async function load() {
            const api = memoAgentApi(projectId);
            try {
                const value = await (id ? api.read(id, signal) : api.list(signal));
                if (signal.aborted) return;
                setState(value);
                if ("status" in value && pending(value)) timer = setTimeout(load, 2000);
            } catch (cause) {
                if (!signal.aborted) setError(userFacingApiError(cause, "Could not open the memo run."));
            }
        }
        if (polling) timer = setTimeout(load, 2000);
        else void load();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [projectId, id, reload, polling]);

    async function submit(decision?: MemoDraftDecision) {
        if (locked.current || !state) return;
        const value = decision ?? ("scenario" in state ? { ...state.scenario, id: crypto.randomUUID() } : null);
        if (!value) return;
        locked.current = true;
        active.current?.abort();
        setBusy(true);
        try {
            const next = await memoAgentApi(projectId).submit(id, value);
            if (!id) {
                router.push(runPath + encodeURIComponent(next.id));
                return;
            }
            setState(next);
            if (decision?.action === "folio" && next.folio_id) router.push(folioPath(projectId, next.folio_id));
            if (pending(next)) setReload(n => n + 1);
        } catch (cause) {
            setError(userFacingApiError(cause, "Could not confirm the action. Reload to check the latest state."));
        } finally {
            locked.current = false;
            setBusy(false);
        }
    }

    return <GlassCardUI><section aria-label="Research to Memo" className="space-y-4 p-5 text-sm [overflow-wrap:anywhere]">
        {id && <nav className="flex flex-wrap justify-between gap-3">
            <Link className="underline" href={path}>{agents ? "Back to runs" : "Back to research"}</Link>
            <Link className="underline" href={otherView + encodeURIComponent(id)}>{agents ? "Open run in Research" : "Open run in Agents"}</Link>
        </nav>}
        <h2 className="text-lg font-medium">Research to Memo</h2>
        <p className="text-muted-foreground">Ontario · Synthetic email scenario · Local Ollama Qwen2.5 3B</p>
        {error ? <>
            <p role="alert">{error}</p>
            <PillButtonUI tone="white" onClick={() => { setError(""); setState(undefined); setReload(n => n + 1); }}>
                Reload memo runs
            </PillButtonUI>
        </> : !state ? <p role="status">Opening memo runs…</p> : "scenario" in state ? <>
            <p>{state.scenario.question}</p>
            <p>{state.scenario.facts}</p>
            <p>As of {state.scenario.as_of}. Review the five sources before asking the model to draft.</p>
            {!state.enabled && <p role="status">Local drafting is paused. You can still inspect sources.</p>}
            <PillButtonUI tone="black" disabled={busy} onClick={() => void submit()}>Retrieve memo sources</PillButtonUI>
            {agents ? <section aria-label="Runs" className="space-y-2 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-medium">Runs</h3>
                    <PillButtonUI tone="white" disabled={busy} onClick={() => setReload(n => n + 1)}>Refresh runs</PillButtonUI>
                </div>
                {!state.runs.length ? <p>No runs yet. Retrieve the sources to start your first review.</p> :
                    <ul className="space-y-2">{state.runs.map(run => <li key={run.id}>
                        <Link href={runPath + run.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-app-surface p-3 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="min-w-0"><span className="block font-medium">{events[run.last_event] ?? run.status}</span>
                                <span className="text-muted-foreground">Revision {run.revision} · {new Date(run.updated_at).toLocaleString()}</span></span>
                            <span className="underline">{run.status === "review" ? "Resume review" : "Open run"}</span>
                        </Link>
                    </li>)}</ul>}
                {state.runs.length === 25 && <p>Showing your 25 most recently started runs.</p>}
            </section> : !!state.runs.length && <details open>
                <summary className="cursor-pointer">Your memo runs</summary>
                <ul>{state.runs.map(run => <li key={run.id} className="py-1">
                    <Link className="underline" href={runPath + run.id}>
                        {new Date(run.created_at).toLocaleString()} · Revision {run.revision} · {run.status}
                    </Link>
                </li>)}</ul>
            </details>}
        </> : <Review key={state.id + state.events.length} projectId={projectId} run={state} busy={busy} submit={submit} />}
    </section></GlassCardUI>;
}

function Review({ projectId, run, busy, submit }: {
    projectId: string; run: MemoDraftRun; busy: boolean; submit: (decision: MemoDraftDecision) => Promise<void>;
}) {
    const { input, passages, status, revision, checkpoint, memo_id } = run;
    const { phase, versions } = input;
    const draft = versions.at(-1);
    const [analysis, setAnalysis] = useState(draft?.claims[1]?.text ?? "");
    const [checks, setChecks] = useState<MemoClaimCheck[]>(() =>
        draft?.claims.map(() => ({ state: "unverified", rationale: "" })) ?? []);
    const gate = { revision, checkpoint: checkpoint ?? "" };
    const review = status === "review" && !!checkpoint && passages.length === 5;
    const assess = review && phase === "claims";
    const blocked = status === "partial" || status === "failed";
    const step = status === "completed" ? 4 : pending(run) ? 1 : phase === "sources" ? 0 : phase === "approval" ? 3 : 2;
    const change = checks.some(item => item.state !== "verified");
    const dirty = draft && analysis.trim() !== draft.claims[1].text;
    function updateCheck(index: number, patch: Partial<MemoClaimCheck>) {
        setChecks(values => values.map((item, i) => i === index ? { ...item, ...patch } : item));
    }
    return <>
        {!blocked && status !== "cancelled" && <ol aria-label="Memo progress" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {["Sources", "Draft", "CiteCheck", "Approval", "Folio"].map((label, i) =>
                <li key={label} aria-current={i === step ? "step" : undefined}
                    className={i === step ? "font-medium underline underline-offset-4" : "text-muted-foreground"}>
                    {i + 1}. {label}
                </li>)}
        </ol>}
        <h3 className="font-medium">{input.question}</h3>
        <p>{input.facts}</p>
        <p>As of {input.as_of} · Revision {revision}</p>
        <p role="status">{pending(run) ? "Preparing a private draft… You can leave and reopen this run."
            : events[run.events.at(-1)?.event ?? ""] ?? status}</p>
        {status === "completed" && !run.folio_id && <p>Create a separate editable draft in Folio. The original approval applies only to this memo.</p>}
        {memo_id && <div className="flex flex-wrap items-center gap-3">
            {status === "completed" && checkpoint && (run.folio_id
                ? <Link className="underline" href={folioPath(projectId, run.folio_id)}>Open Folio draft</Link>
                : <PillButtonUI tone="black" disabled={busy} onClick={() => void submit({ action: "folio", ...gate })}>Create Folio draft</PillButtonUI>)}
            <Link className="underline" href={researchPath(projectId) + "?memo=" + memo_id}>Open saved memo</Link>
            {status === "completed" && checkpoint &&
                <a className="underline" href={memoAgentApi(projectId).file(run.id, checkpoint)}>Download approved DOCX</a>}
        </div>}
        {review && run.review_until && <p>Decide by {new Date(run.review_until).toLocaleString()}.</p>}
        {blocked && <p role="alert">{memo_id ? "Export is blocked. Start a new review with the current evidence."
            : "Drafting and approval are blocked. Reopen when the cause is resolved."}</p>}
        {review && phase === "sources" && <p>Check each provision. Approval sends the sample facts, question and section 19 to the local model. NorthWrit attaches the five statutory passages. No shared memo is saved yet.</p>}
        {draft && !blocked && status !== "cancelled" && <>
            {review && <p>Check the model’s application against the facts and section 19. The statutory passages are fixed. Save your decisions or submit your revision before leaving this page.</p>}
            {draft.claims.map((claim, i) => {
                const source = passages[claim.source];
                return <article key={claim.heading} className="space-y-2 py-2">
                    <h4 className="font-medium">{claim.heading}</h4>
                    {i === 1 && <p>{claim.text}</p>}
                    {source && (i === 1 ? <details>
                        <summary className="cursor-pointer underline">Inspect section 19</summary>
                        <PassageCard passage={source}><PassageLink passage={source} projectId={projectId} /></PassageCard>
                    </details> :
                        <PassageCard passage={source}><PassageLink passage={source} projectId={projectId} /></PassageCard>)}
                    {draft.checks?.[i] && <p>{draft.checks[i].state} · {draft.checks[i].rationale}</p>}
                    {assess && <div className="grid gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
                        <label>Support · {claim.heading}
                            <select className={FORM_CONTROL_GLASS_CLASS} disabled={busy} value={checks[i].state}
                                onChange={e => updateCheck(i, { state: e.target.value as MemoClaimCheck["state"] })}>
                                <option value="unverified">Unverified</option>
                                <option value="contradicted">Contradicted</option>
                                <option value="verified">Verified</option>
                            </select>
                        </label>
                        <label>Reason · {claim.heading}
                            <input className={FORM_CONTROL_GLASS_CLASS} maxLength={1000} disabled={busy}
                                value={checks[i].rationale} onChange={e => updateCheck(i, { rationale: e.target.value })} />
                        </label>
                    </div>}
                </article>;
            })}
            <details><summary className="cursor-pointer">Exact memo text</summary>
                <p className="whitespace-pre-wrap">{draft.finding}</p>
            </details>
            {review && revision < 5 && <label className="block">Edit application
                <textarea className={FORM_CONTROL_GLASS_CLASS + " py-2"} rows={5} maxLength={1200} disabled={busy}
                    value={analysis} onChange={e => setAnalysis(e.target.value)} />
            </label>}
            {review && phase === "approval" && <p>Approval shares this revision and six assessments with the Matter. Confirm the exact memo text first.</p>}
        </>}
        {!draft && status !== "cancelled" && passages.map(p => <PassageCard key={p.section_id} passage={p} />)}
        <div className="flex flex-wrap items-center gap-2">
            {review && phase === "sources" && <PillButtonUI tone="black" disabled={busy}
                onClick={() => void submit({ action: "draft", ...gate })}>Approve sources and draft</PillButtonUI>}
            {assess && <PillButtonUI tone="black" disabled={busy || dirty || checks.some(item => item.rationale.trim().length < 3)}
                onClick={() => void submit({ action: "assess", checks, ...gate })}>{change ? "Request changes" : "Save CiteCheck"}</PillButtonUI>}
            {review && dirty && <PillButtonUI tone="black" disabled={busy || analysis.trim().length < 3}
                onClick={() => void submit({ action: "revise", analysis, ...gate })}>Submit revision</PillButtonUI>}
            {review && phase === "approval" && <PillButtonUI tone="black" disabled={busy || dirty}
                onClick={() => void submit({ action: "approve", ...gate })}>Approve and save memo</PillButtonUI>}
            {blocked && !memo_id && (draft || input.attempts < 2) && <PillButtonUI tone="white" disabled={busy}
                onClick={() => void submit({ action: "retry" })}>Reopen review</PillButtonUI>}
            {status !== "cancelled" && !memo_id && <PillButtonUI tone="white" disabled={busy}
                onClick={() => void submit({ action: "cancel" })}>Stop memo run</PillButtonUI>}
        </div>
        <details><summary className="cursor-pointer">Memo run history</summary>
            <ol>{run.events.map((event, i) => <li key={i}>
                {new Date(event.at).toLocaleString()} · Revision {event.revision} · {events[event.event] ?? event.event}
                {event.outputTokens != null && ` · ${event.inputTokens} input tokens · ${event.outputTokens} output tokens`}
            </li>)}</ol>
            {versions.map((version, i) => <details key={i}>
                <summary>Revision {i + 1} · {i === 0 ? "First generation" : "Editor revision"}</summary>
                <p className="whitespace-pre-wrap">{version.finding}</p>
                {version.checks?.map((item, j) => <p key={j}>{version.claims[j].heading} · {item.state} · {item.rationale}</p>)}
            </details>)}
        </details>
    </>;
}
