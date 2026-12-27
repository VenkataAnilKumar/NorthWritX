"use client";

import { useCallback, useEffect, useState } from "react";
import type { AgentLibrary } from "@northwrit/contracts";
import { loadAgentLibrary } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";

// The owner is keyed by account and workspace. Never carry private rows across
// either boundary, or replace an unsaved builder form during a background read.
export function useAgentLibrary(workspace: string, watchActivity: boolean) {
    const [data, setData] = useState<AgentLibrary>();
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const refresh = useCallback(() => {
        setError("");
        setData(undefined);
        setReload(n => n + 1);
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        loadAgentLibrary(workspace, signal).then(result => {
            if (!signal.aborted) setData(result);
        }).catch(cause => {
            if (!signal.aborted) setError(userFacingApiError(cause, "Could not open this workspace."));
        });
        return () => controller.abort();
    }, [workspace, reload]);

    // Keep the previous links mounted while monitoring. Never poll the builder or
    // let a late response replace an edit after leaving the activity view.
    useEffect(() => {
        if (!watchActivity || !data) return;
        const running = data.recent.some(row => row.status === "running" || row.status === "queued");
        const deadline = data.pending[0]?.review_until;
        if (!running && !deadline) return;
        const delay = running ? 10000 : Math.min(60000, Math.max(5000, Date.parse(deadline!) - Date.now()));
        const controller = new AbortController();
        const { signal } = controller;
        const timer = setTimeout(async () => {
            if (document.visibilityState !== "visible") return;
            try {
                const next = await loadAgentLibrary(workspace, signal);
                if (!signal.aborted) setData(next);
            } catch (cause) {
                if (signal.aborted) return;
                setData(undefined);
                setError(userFacingApiError(cause, "Could not refresh activity."));
            }
        }, delay);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [workspace, watchActivity, data]);

    useEffect(() => {
        if (!watchActivity) return;
        function resume() {
            if (document.visibilityState === "visible") refresh();
        }
        window.addEventListener("online", refresh);
        document.addEventListener("visibilitychange", resume);
        return () => {
            window.removeEventListener("online", refresh);
            document.removeEventListener("visibilitychange", resume);
        };
    }, [refresh, watchActivity]);

    return { data, setData, error, setError, refresh };
}
