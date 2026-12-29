"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReportFilingAction, ReportFilings } from "@northwrit/contracts";
import { changeReportFiling, loadReportFilings } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";

/** Apps need the Agents and LexHub sections they add to. */
export const appsEnabled = () => process.env.NEXT_PUBLIC_LEXHUB_APPS === "1"
    && process.env.NEXT_PUBLIC_AGENT_INBOX === "1" && process.env.NEXT_PUBLIC_LEXHUB_CATALOG === "1";

/** One person's filings and Google Drive connection in one workspace. */
export function useReportFilings(workspace: string) {
    const [data, setData] = useState<ReportFilings>();
    const [error, setError] = useState("");
    // A refused decision stays on screen while the list behind it reloads.
    const [refusal, setRefusal] = useState("");
    const [busy, setBusy] = useState(false);
    const [reload, setReload] = useState(0);
    const active = useRef(true);
    const changes = useRef(0);
    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    const load = useCallback(() => setReload(n => n + 1), []);
    const refresh = useCallback(() => { setRefusal(""); load(); }, [load]);
    useEffect(() => {
        const controller = new AbortController();
        const started = changes.current;
        loadReportFilings(workspace, controller.signal).then(result => {
            // A slow read must not replace the result of a newer decision.
            if (controller.signal.aborted || started !== changes.current) return;
            setData(result);
            setError("");
        }).catch(cause => {
            if (!controller.signal.aborted) setError(userFacingApiError(cause, "Could not load Google Drive filing."));
        });
        return () => controller.abort();
    }, [workspace, reload]);

    // Follow a filing until Google Drive confirms it. Nothing else here changes on its own.
    const moving = !!data?.reports.some(row => row.filing?.state === "queued" || row.filing?.state === "dispatching");
    useEffect(() => {
        if (!moving || busy) return;
        const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 4000);
        return () => clearInterval(timer);
    }, [moving, busy, load]);

    const change = useCallback(async (action: ReportFilingAction) => {
        setBusy(true);
        setRefusal("");
        changes.current++;
        try {
            const result = await changeReportFiling(workspace, action);
            if (!active.current) return false;
            setData(result);
            return true;
        } catch (cause) {
            if (active.current) {
                setRefusal(userFacingApiError(cause, "Could not confirm the change. Refresh to check it."));
                load();
            }
            return false;
        } finally {
            changes.current++;
            if (active.current) setBusy(false);
        }
    }, [workspace, load]);

    return { data, error: refusal || error, busy, change, refresh };
}
