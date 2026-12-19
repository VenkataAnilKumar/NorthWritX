"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ResearchFiling, ResearchFilingAction } from "@northwrit/contracts";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { researchFiling } from "@/app/lib/northwritApi";

const messages: Record<ResearchFiling["state"], string> = {
    available: "Saving a memo does not send it. Review a separate test filing here.",
    unavailable: "The original memo or its evidence is unavailable.",
    review: "Review the exact filing below before approving.",
    queued: "Waiting for the filing worker.",
    dispatching: "Dispatch started. Stopping cannot undo a filing already accepted.",
    partial: "The outcome is unknown. Check for a receipt before taking further action.",
    recorded: "Receipt recorded. Finishing the filing.",
    completed: "Test filing confirmed.",
    cancelled: "Filing stopped. No record was accepted.",
    expired: "A new approval is required. Review the filing again.",
    blocked: "Filing blocked. Check editor access and the original evidence.",
};

export function ResearchFilingPanel({ projectId, id }: { projectId: string; id: string }) {
    const [filing, setFiling] = useState<ResearchFiling | null>();
    const [busy, setBusy] = useState(false);
    const active = useRef<AbortController | null>(null);
    const deciding = useRef(false);
    const request = useCallback(async (action?: ResearchFilingAction) => {
        if (deciding.current) return;
        deciding.current = Boolean(action);
        active.current?.abort();
        const controller = new AbortController();
        active.current = controller;
        if (action) setBusy(true);
        try {
            const result = await researchFiling(projectId, id, controller.signal, action);
            if (!controller.signal.aborted) setFiling(result);
        } catch {
            if (!controller.signal.aborted) setFiling(null);
        } finally {
            if (!controller.signal.aborted) {
                deciding.current = false;
                active.current = null;
                setBusy(false);
            }
        }
    }, [projectId, id]);

    useEffect(() => {
        void request();
        return () => active.current?.abort();
    }, [request]);
    useEffect(() => {
        if (busy || !filing || !["queued", "dispatching", "recorded"].includes(filing.state)) return;
        const timer = setTimeout(() => void request(), 1500);
        return () => clearTimeout(timer);
    }, [filing, busy, request]);

    const current = filing && "checkpoint" in filing ? filing : null;
    const payload = current?.payload;
    return <GlassCardUI>
        <section aria-label="Test filing" className="space-y-3 break-words p-5">
            <h2 className="font-medium">Test filing</h2>
            <p className="text-sm text-muted-foreground">Synthetic exercise only. No court or external recipient is contacted.</p>
            <p role="status">{filing === undefined ? "Checking filing status…" : filing === null
                ? "Could not confirm the filing status. Reload before trying again." : messages[filing.state]}</p>
            {current?.stop_requested && current.state !== "cancelled" && <p>
                {current.receipt ? "The filing was accepted before the stop took effect." : "Stop requested. Checking for a prior filing."}
            </p>}
            {current?.receipt && <p>Receipt · {current.receipt}</p>}
            {current?.state === "review" && (payload ? <>
                <dl className="grid gap-1 text-sm">
                    <div><dt>Operation</dt><dd>{payload.operation} · Revision {payload.revision}</dd></div>
                    <div><dt>Destination</dt><dd>{payload.destination}</dd></div>
                    <div><dt>Recipient</dt><dd>{payload.recipient}</dd></div>
                    <div><dt>Approval expires</dt><dd>{new Date(current.expires_at).toLocaleString()}</dd></div>
                </dl>
                <h3 className="font-medium">Content to file</h3>
                <pre className="whitespace-pre-wrap break-all text-sm">{JSON.stringify(payload.content, null, 2)}</pre>
                <p className="break-all text-sm text-muted-foreground">SHA-256 · {current.digest}</p>
            </> : <p role="alert">The evidence has changed. Stop this filing.</p>)}
            <div className="flex flex-wrap gap-2">
                {filing === null && <PillButtonUI tone="white" onClick={() => void request()}>Reload filing</PillButtonUI>}
                {(filing?.state === "available" || filing?.state === "expired") &&
                    <PillButtonUI tone="white" disabled={busy} onClick={() => void request({ action: "prepare" })}>Review test filing</PillButtonUI>}
                {current?.state === "review" && payload && <PillButtonUI tone="white" disabled={busy}
                    onClick={() => void request({ action: "approve", checkpoint: current.checkpoint })}>Approve test filing</PillButtonUI>}
                {current?.state === "partial" && <PillButtonUI tone="white" disabled={busy}
                    onClick={() => void request({ action: "reconcile", checkpoint: current.checkpoint })}>Check receipt</PillButtonUI>}
                {current && !current.stop_requested && ["review", "queued", "dispatching", "partial"].includes(current.state) &&
                    <PillButtonUI tone="white" disabled={busy}
                        onClick={() => void request({ action: "cancel", checkpoint: current.checkpoint })}>Stop filing</PillButtonUI>}
            </div>
        </section>
    </GlassCardUI>;
}
