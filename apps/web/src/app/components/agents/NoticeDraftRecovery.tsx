import { useEffect, useRef, useState } from "react";
import type { AgentLibrary } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { loadAgentLibrary, NorthWritApiError } from "@/app/lib/northwritApi";
import { TABLE_CHECKBOX_CLASS } from "../shared/TablePrimitive";
import { criticNames, draftingNames } from "./NoticeTeam";
import { sampleNotice } from "./starters";

// The comparison is limited to editable settings. Never reapply a test result,
// version identity, publication decision or permission from the stale draft.
export function noticeFields(data: AgentLibrary) {
    const saved = data.draft ?? data.versions[0];
    const team = saved?.workflow?.team;
    const sample = data.draft?.sample;
    return {
        name: saved?.name ?? "",
        instructions: saved?.workflow?.instructions ?? "",
        days: String(saved?.minimum_days ?? 1),
        comparison: !!team?.comparison,
        drafting: team?.drafting ?? "work-product-drafting@1",
        critic: team?.critic ?? "terms-critic@1",
        max_passes: team?.max_passes ?? 3,
        original: String(sample?.original ?? sampleNotice.original),
        amended: String(sample?.amended ?? sampleNotice.amended),
        ceiling: String(sample?.ceiling ?? sampleNotice.ceiling),
        missing: sample?.missing_schedule ?? false,
    };
}

type Fields = ReturnType<typeof noticeFields>;
type Field = keyof Fields;
const labels: Record<Field, string> = {
    name: "Preset name", instructions: "Private reviewer instructions", days: "Minimum days above the ceiling",
    comparison: "Comparison with original", drafting: "Drafting specialist", critic: "Review specialist",
    max_passes: "Maximum preparation attempts", original: "Original notice days", amended: "Amended notice days",
    ceiling: "Playbook ceiling", missing: "Missing schedule flag",
};

function display(values: Fields, field: Field) {
    if (field === "drafting") return draftingNames[values.drafting];
    if (field === "critic") return criticNames[values.critic];
    const value = values[field];
    return typeof value === "boolean" ? value ? "Yes" : "No" : value === "" ? "Empty" : value;
}

export function lostLibraryAccess(error: unknown) {
    return error instanceof NorthWritApiError && [401, 403, 404].includes(error.status);
}

type Props = {
    workspace: string;
    base: AgentLibrary;
    local: Fields;
    unavailable: () => void;
    resume: () => void;
    resolve: (data: AgentLibrary, edits?: Fields) => void;
};

export function NoticeDraftRecovery({ workspace, base, local, unavailable, resume, resolve }: Props) {
    const [latest, setLatest] = useState<AgentLibrary>();
    const [offline, setOffline] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [selected, setSelected] = useState<Field[]>([]);
    const [confirm, setConfirm] = useState(false);
    const title = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        title.current?.focus();
        loadAgentLibrary(workspace, signal).then(data => {
            if (signal.aborted) return;
            if (!data.installed.includes("contract-notice@1")) unavailable();
            else setLatest(data);
        }).catch(error => {
            if (signal.aborted) return;
            if (lostLibraryAccess(error)) unavailable();
            else setOffline(true);
        });
        return () => controller.abort();
    }, [workspace, attempt, unavailable]);

    const original = noticeFields(base);
    const stored = latest && noticeFields(latest);
    const sameBase = latest && base.draft?.id === latest.draft?.id && base.versions[0]?.id === latest.versions[0]?.id;
    const changed = (Object.keys(labels) as Field[]).filter(key => stored && local[key] !== stored[key]);
    const choices = changed.filter(key => original[key] !== local[key]);
    const openLatest = latest && <PillButtonUI tone="white" onClick={() => resolve(latest)}>Open latest settings</PillButtonUI>;

    return <section aria-label="Draft recovery" className="agent-paper space-y-4 p-5">
        <h2 className="font-serif text-2xl" tabIndex={-1} ref={title}>Check your private draft</h2>
        {offline ? <>
            <p role="alert">Could not check the saved draft. Your edits are still in this tab. Keep it open and retry when connected.</p>
            <PillButtonUI tone="white" onClick={() => { setOffline(false); setAttempt(n => n + 1); }}>Retry check</PillButtonUI>
        </> : !latest || !stored ? <p role="status">Checking the latest saved settings…</p>
        : sameBase ? <>
            <p role="status">The saved settings haven’t changed. Return to your edits and try again.</p>
            <PillButtonUI tone="white" onClick={resume}>Return to editor</PillButtonUI>
        </> : !changed.length ? <>
            <p role="status">{latest.draft ? "These settings match your latest private draft."
                : latest.versions.length ? "These settings match private version " + latest.versions[0].revision + "."
                : "There is no saved draft or version."}</p>
            {openLatest}
        </> : <>
            <p role="status">{choices.length
                ? "Choose which edits to keep from this tab. All other fields will use the latest values."
                : "The latest settings differ from the ones you opened. You have no unsaved edits."}</p>
            {changed.map(key => <div key={key} className="space-y-2 border-t border-border pt-3">
                <h3 className="font-medium">{labels[key]}</h3>
                <dl className="grid gap-3 @2xl:grid-cols-3">
                    {([["Original", original], ["This tab", local], ["Latest", stored]] as const).map(([label, values]) =>
                        <div className="min-w-0" key={label}>
                            <dt className="text-xs text-muted-foreground">{label}</dt>
                            <dd className="whitespace-pre-wrap">{display(values, key)}</dd>
                        </div>)}
                </dl>
                {choices.includes(key) && <label className="flex min-h-8 cursor-pointer items-center gap-2">
                    <input type="checkbox" className={TABLE_CHECKBOX_CLASS} disabled={confirm} checked={selected.includes(key)}
                        onChange={event => setSelected(event.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
                    Keep my {labels[key].toLowerCase()}
                </label>}
            </div>)}
            {!choices.length ? openLatest : confirm ? <>
                <p role="alert">Discard this tab’s edits and open the latest settings?</p>
                <div className="flex flex-wrap items-center gap-2">
                    <PillButtonUI tone="white" onClick={() => setConfirm(false)}>Cancel</PillButtonUI>
                    <PillButtonUI tone="black" onClick={() => resolve(latest)}>Discard my edits</PillButtonUI>
                </div>
            </> : <div className="flex flex-wrap items-center gap-2">
                <PillButtonUI tone="white" onClick={() => setConfirm(true)}>Use latest</PillButtonUI>
                <PillButtonUI className="agent-action" tone="black" disabled={!selected.length}
                    onClick={() => {
                        const edits = { ...stored };
                        for (const key of selected) Object.assign(edits, { [key]: local[key] });
                        resolve(latest, edits);
                    }}>Reapply selected edits</PillButtonUI>
            </div>}
        </>}
    </section>;
}
