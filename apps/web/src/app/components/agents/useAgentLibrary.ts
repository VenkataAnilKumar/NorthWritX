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
