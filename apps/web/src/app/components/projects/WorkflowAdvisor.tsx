"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import type { WorkflowSuggestion } from "@northwrit/contracts";
import { workflowSuggestions } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { ModalTextarea } from "@/app/components/modals/ModalTextarea";
import { researchPath } from "./ResearchPassageLink";

const eventNames: Record<WorkflowSuggestion["events"][number]["event"], string> = {
    queued: "Queued", claimed: "Worker started", preparing: "Preparing request",
    inference: "Local inference", suggested: "Choice recorded", cancelled: "Stopped",
    denied: "Access denied", expired: "Timed out", invalid_output: "Invalid response",
    unavailable: "Model unavailable", worker_failed: "Worker failed",
};

function pending(run: WorkflowSuggestion | null) {
    return run?.status === "queued" || run?.status === "running";
}

function resultText(run: WorkflowSuggestion) {
    if (run.status === "queued") return "Waiting for the local model…";
    if (run.status === "running") return "Finding a workflow…";
    if (run.status === "cancelled") return "Stopped. No suggestion was saved.";
    if (run.status === "failed") {
        switch (run.events.at(-1)?.event) {
            case "denied": return "The local model or Matter is no longer available.";
            case "expired": return "The request timed out. Try a new suggestion.";
            case "invalid_output": return "The model did not return a valid choice. Try a more specific task.";
            default: return "The local model could not finish. Try again later.";
        }
    }
    if (run.route === "notice") return "Suggested workflow · Contract Intake & Review";
    if (run.route === "research") return "Suggested workflow · Matter Research";
    return "No matching workflow. Try a notice period comparison or an Ontario electronic acceptance question.";
}

export function WorkflowAdvisor({ projectId }: { projectId: string }) {
    const id = useId();
    const [task, setTask] = useState("");
    const [run, setRun] = useState<WorkflowSuggestion | null>(null);
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const lock = useRef(false);
    const active = useRef<AbortController | null>(null);

    const pendingId = run && pending(run) ? run.id : null;
    useEffect(() => {
        if (busy || error || (ready && !pendingId)) return;
        const client = workflowSuggestions(projectId);
        const controller = new AbortController();
        active.current = controller;
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout>;
        async function load() {
            if (signal.aborted) return;
            try {
                const next = await (pendingId ? client.read(pendingId, signal) : client.latest(signal));
                if (signal.aborted) return;
                setRun(next);
                setReady(true);
                if (pendingId && next && pending(next)) timer = setTimeout(load, 1000);
            } catch (cause) {
                if (signal.aborted) return;
                setRun(null);
                setError(userFacingApiError(cause, "Could not retrieve your last suggestion."));
            }
        }
        if (pendingId) timer = setTimeout(load, 1000);
        else void load();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [projectId, ready, pendingId, busy, error]);

    async function submit(event: FormEvent) {
        event.preventDefault();
        const stop = run && pending(run);
        if (!ready || lock.current || error || (!stop && !task.trim())) return;
        lock.current = true;
        active.current?.abort();
        setBusy(true);
        try {
            const client = workflowSuggestions(projectId);
            const next = stop ? await client.cancel(run.id) : await client.start({
                request_id: crypto.randomUUID(), task: task.trim(),
            });
            setRun(next);
        } catch (cause) {
            setRun(null);
            setError(userFacingApiError(cause, "Could not confirm the request. Reload to check its status."));
        } finally {
            // A lost response can still mean the server accepted this task.
            setTask("");
            setBusy(false);
            lock.current = false;
        }
    }

    return <GlassCardUI><section aria-label="Workflow suggestions" className="max-w-3xl space-y-3 p-4 text-sm">
        <h3 className="font-medium">Find a workflow</h3>
        <p id={id} className="text-muted-foreground">Synthetic pilot · Only your task goes to local Qwen2.5 3B.
            Use sample facts. You choose whether to open the suggestion.</p>
        {error ? <div className="space-y-2">
            <p role="alert">{error}</p>
            <PillButtonUI tone="white" onClick={() => {
                setReady(false);
                setError("");
            }}>Reload suggestion</PillButtonUI>
        </div> : !ready ? <p role="status">Loading your latest suggestion…</p> :
            <form className="space-y-3" onSubmit={submit}>
                {run && (!task.trim() || pending(run)) && <div className="space-y-1">
                    <p role="status">{resultText(run)}</p>
                    <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer">Run details · {new Date(run.created_at).toLocaleString()}</summary>
                        <ol className="mt-1 space-y-1">
                            {run.events.map(entry => <li key={entry.event}>
                                {new Date(entry.at).toLocaleTimeString()} · {eventNames[entry.event]}
                                {entry.elapsedMs != null && ` · ${(entry.elapsedMs / 1000).toFixed(1)} s`}
                                {entry.inputTokens != null && entry.outputTokens != null &&
                                    ` · ${entry.inputTokens} input tokens · ${entry.outputTokens} output tokens`}
                            </li>)}
                        </ol>
                    </details>
                    {run.status === "completed" && run.route === "notice" &&
                        <Link className="underline" href={{ pathname: `/projects/${encodeURIComponent(projectId)}/drafts`, query: { intake: "notice" } }}>
                            Open notice review
                        </Link>}
                    {run.status === "completed" && run.route === "research" &&
                        <Link className="underline" href={researchPath(projectId)}>Open Matter Research</Link>}
                </div>}
                {!pending(run) && <ModalTextarea aria-label="Describe one task" aria-describedby={id}
                    placeholder="Compare the amended notice period with our playbook ceiling."
                    required maxLength={500} disabled={busy} value={task}
                    onChange={event => setTask(event.target.value)} />}
                <PillButtonUI type="submit" tone={pending(run) ? "white" : "black"}
                    disabled={busy || (!pending(run) && !task.trim())}>
                    {pending(run) ? "Stop suggestion" : "Suggest workflow"}
                </PillButtonUI>
            </form>}
    </section></GlassCardUI>;
}
