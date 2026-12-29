"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { NoticeAgentDecision, NoticeAgentResult, NoticeAgentSource } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FORM_CONTROL_GLASS_CLASS, FormTextInput, FieldLabel } from "@/app/components/ui/form-field";
import { NoticeEvidence } from "../agents/NoticeComparison";
import { criticNames, draftingNames } from "../agents/NoticeTeam";
import { privateAgentApi } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";

function reviewUrl(path: string, source: NoticeAgentSource, notice = source.source_run) {
    return path + "/agents?" + new URLSearchParams({ notice, product: source.product_id, version: source.version_id });
}

export function AgentBuilder({ projectId, catalog = false, sourceId }: {
    projectId: string; catalog?: boolean; sourceId?: string;
}) {
    const [sources, setSources] = useState<NoticeAgentSource[]>();
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [selection, setSelection] = useState(sourceId);
    const [busy, setBusy] = useState(false);
    const path = "/projects/" + encodeURIComponent(projectId);
    useEffect(() => {
        const controller = new AbortController();
        privateAgentApi(projectId).list(controller.signal).then(rows => {
            if (!controller.signal.aborted) setSources(rows);
        }).catch(cause => {
            if (!controller.signal.aborted) setError(userFacingApiError(cause, "Could not load saved reviews."));
        });
        return () => controller.abort();
    }, [projectId, reload]);

    function refresh() {
        setError("");
        setSources(undefined);
        setReload(n => n + 1);
    }
    if (error) return <div role="alert">{error} <PillButtonUI tone="white" onClick={refresh}>Retry</PillButtonUI></div>;
    if (!sources) return <p role="status">Loading private setups…</p>;
    if (catalog) {
        const active = sources.filter(row => row.state === "active");
        return active.length ? <section className="space-y-2" aria-label="Private agents">
            <h2 className="text-lg font-medium">Your private agents</h2>
            {active.map(row => <Link key={row.source_run} className="block underline [overflow-wrap:anywhere]"
                href={path + "/agents?view=builder&source=" + encodeURIComponent(row.source_run)}>
                {row.task} · {row.minimum_days} days minimum · Review setup
            </Link>)}
        </section> : null;
    }
    const source = selection ? sources.find(row => row.source_run === selection) : sources[0];
    if (!source) return <div className="space-y-3">
        <h2 className="text-lg font-medium">{selection ? "Review unavailable" : "Start with a notice review"}</h2>
        <p>Prepare a private Contract Review. When it is ready, <Link className="underline" href="/agents?view=builder">copy a preset in Agent Builder</Link> without sharing the report.</p>
        <Link className="underline" href={path + "/drafts?intake=notice"}>Start Contract Review</Link>
    </div>;
    return <GlassCardUI><section aria-label="Build Agent" className="space-y-4 p-5 text-sm">
        <h2 className="text-lg font-medium">Build a private Contract Review agent</h2>
        <p>Reuse the two notice clauses and playbook rule from the chosen review. NorthWrit checks the evidence before every run.
            Each report stays private until you save it to the Matter.</p>
        {source.private_until && <p>Private source · Review by {new Date(source.private_until).toLocaleString()}.
            Stopping the source review or letting it expire blocks this setup.</p>}
        <div>
            <FieldLabel htmlFor="agent-source">Source review</FieldLabel>
            <select className={FORM_CONTROL_GLASS_CLASS} id="agent-source" disabled={busy} value={source.source_run}
                onChange={event => setSelection(event.target.value)}>
                {sources.map(row => <option key={row.source_run} value={row.source_run}>
                    {row.task || "Contract Review"} · {new Date(row.created_at).toLocaleString()} · {row.source_run.slice(0, 8)}
                </option>)}
            </select>
        </div>
        <Link className="inline-block underline" href={reviewUrl(path, source)}>{source.private_until ? "Inspect private review" : "Inspect saved review"}</Link>
        <Setup key={source.source_run} source={source} projectId={projectId} path={path} busy={busy} setBusy={setBusy}
            refresh={refresh} update={result => setSources(sources.map(row => row === source ? {
                ...row, task: result.task, minimum_days: result.minimum_days, revision: result.revision, state: result.state,
            } : row))} />
    </section></GlassCardUI>;
}

function Setup({ source, projectId, path, busy, setBusy, update, refresh }: {
    source: NoticeAgentSource; projectId: string; path: string; busy: boolean; setBusy: (busy: boolean) => void;
    update: (result: NoticeAgentResult) => void; refresh: () => void;
}) {
    const router = useRouter();
    const [task, setTask] = useState(source.task ?? "");
    const [days, setDays] = useState(String(source.minimum_days ?? 1));
    const [sample, setSample] = useState<NoticeAgentResult["sample"]>();
    const [error, setError] = useState("");
    const request = useRef<string | null>(null);
    const lock = useRef(false);
    const current = useRef(true);
    useEffect(() => {
        current.current = true;
        return () => { current.current = false; };
    }, []);
    const dirty = task.trim() !== source.task || Number(days) !== source.minimum_days || !days;
    const valid = task.trim().length >= 3 && /^\d{1,3}$/.test(days);
    const active = source.state === "active";
    const stopped = !!source.version_state;
    async function decide(action: NoticeAgentDecision["action"]) {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            const base = { source_run: source.source_run, revision: source.revision ?? 0 };
            const result = await privateAgentApi(projectId).decide(action === "save"
                ? { ...base, action, task: task.trim(), minimum_days: Number(days) }
                : action === "run" ? { ...base, action, request_id: request.current ??= crypto.randomUUID() } : { ...base, action });
            if (!current.current) return;
            request.current = null;
            update(result);
            setSample(result.sample);
            if (result.run_id) router.push(reviewUrl(path, source, result.run_id));
        } catch (cause) {
            if (current.current) setError(userFacingApiError(cause, "Check your saved review and reload the setup."));
        } finally {
            lock.current = false;
            if (current.current) setBusy(false);
        }
    }
    return <>
        {source.workflow && <div className="space-y-2 [overflow-wrap:anywhere]">
            <h3 className="font-medium">Copied workflow · Version {source.preset_revision}</h3>
            {source.version_state && <p role="note">{source.version_state === "withdrawn" ? "An administrator withdrew this version" : "You " + source.version_state + " this version"}, so this setup cannot {source.version_state === "suspended"
                ? "be tested or run until you resume it." : "be tested or run again. Copy a newer version instead."}</p>}
            <p>{draftingNames[source.workflow.team.drafting]} · {criticNames[source.workflow.team.critic]} · Up to {source.workflow.team.max_passes} attempts</p>
            {source.workflow.team.comparison && <p>Include change from the original notice period</p>}
            {source.workflow.instructions && <p className="whitespace-pre-wrap">Private reviewer instructions · {source.workflow.instructions}</p>}
        </div>}
        <div className="grid gap-4 sm:grid-cols-2">
            <div><FieldLabel htmlFor="agent-task">Agent name</FieldLabel>
                <FormTextInput id="agent-task" disabled={busy} value={task} maxLength={140} placeholder="Supplier notice check"
                    onChange={event => setTask(event.target.value)} />
                <p className="mt-1 text-muted-foreground">Use 3–140 characters. The name is a label only.</p>
            </div>
            <div><FieldLabel htmlFor="agent-days">Minimum days above the ceiling</FieldLabel>
                <FormTextInput id="agent-days" disabled={busy} inputMode="numeric" value={days} maxLength={3}
                    onChange={event => setDays(event.target.value)} />
                <p className="mt-1 text-muted-foreground">Use 1 for any excess or 0 to always prepare a report.</p>
            </div>
        </div>
        <p role="status">{dirty ? active ? "Saving edits disables this agent until you test it again." : "Save the setup before testing."
            : active ? "Enabled for you. Runs use the saved evidence and rule without a model call."
            : source.state === "tested" ? "Test passed. You can enable this setup."
            : source.state === "failed" ? "Below the minimum or blocked by a missing schedule. Check the setup and test again."
            : "Draft saved. Test the rule against the saved review."}</p>
        {!dirty && sample && <section aria-label="Matter test evidence" className="min-w-0 space-y-2">
            <NoticeEvidence finding={sample} expanded />
            {source.workflow?.team.comparison && <p>Change from original (days) · {sample.amendment.days - sample.original.days}</p>}
        </section>}
        <div className="flex flex-wrap gap-2">
            <PillButtonUI tone="white" disabled={busy || !dirty || !valid || stopped} onClick={() => void decide("save")}>Save draft</PillButtonUI>
            {active ? <>
                <PillButtonUI tone="white" disabled={busy || dirty || stopped} onClick={() => void decide("run")}>Run privately</PillButtonUI>
                <PillButtonUI tone="white" disabled={busy} onClick={() => void decide("disable")}>Disable</PillButtonUI>
            </> : <>
                <PillButtonUI tone="white" disabled={busy || dirty || stopped} onClick={() => void decide("test")}>Test setup</PillButtonUI>
                <PillButtonUI tone="white" disabled={busy || dirty || stopped || source.state !== "tested"} onClick={() => void decide("enable")}>Enable for me</PillButtonUI>
            </>}
        </div>
        {error && <div role="alert">{error} <PillButtonUI tone="white" onClick={refresh}>Reload setup</PillButtonUI></div>}
    </>;
}
