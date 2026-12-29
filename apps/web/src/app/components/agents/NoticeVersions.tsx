import { useState } from "react";
import type { AgentLibrary, AgentLibraryAction, AgentPreset, AgentVersionEvent } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FormTextInput } from "../ui/form-field";
import VersionTimeline from "./lobehub/AgentProfile/VersionTimeline";
import { FirmSubmissions, ReasonForm } from "./FirmSetups";
import { VersionComparison } from "./VersionComparison";
import { criticNames, draftingNames } from "./NoticeTeam";

type Step = "suspend" | "resume" | "retire";
type Panel = Step | "submit";
const eventNames: Record<AgentVersionEvent["event"], string> = {
    released: "saved", rolled_back: "restored", suspended: "suspended", resumed: "resumed", retired: "retired", cloned: "copied to a new draft", adopted: "copied from your firm",
};
const steps: Record<Step, { button: string; confirm: string; effect: string }> = {
    suspend: { button: "Suspend", confirm: "Suspend version",
        effect: "Its Matter setups cannot start new reviews. Queued and running reviews stop, and unshared reports are withheld until you resume it." },
    resume: { button: "Resume", confirm: "Resume version",
        effect: "Its Matter setups can start reviews again. Stopped reviews need Retry preparation. Reports still inside their review time come back." },
    retire: { button: "Retire", confirm: "Retire version",
        effect: "Its Matter setups can never start another review. Reviews already started can finish, unless the version is suspended. This cannot be undone." },
};

function describe({ minimum_days, workflow }: AgentPreset) {
    return [minimum_days ? "Minimum " + minimum_days + (minimum_days === 1 ? " day" : " days") : "Always prepares a report",
        workflow && draftingNames[workflow.team.drafting], workflow && criticNames[workflow.team.critic],
        workflow?.team.comparison && "Change from the original period"].filter(Boolean).join(" · ");
}

function runLine({ runs }: AgentPreset) {
    return runs?.started ? " · " + runs.started + (runs.started === 1 ? " review started, " : " reviews started, ") + runs.prepared + " prepared a report"
        + (runs.rejected ? ", " + runs.rejected + " stopped by a check" : "") : "";
}

function testLine({ test }: AgentVersionEvent) {
    return test && "Sample test passed · " + test.sample.original + ", " + test.sample.amended + " and " + test.sample.ceiling + " days";
}

/** Saved versions with the actions their owner may take. `blocked` holds changes that would replace unsaved work. */
export function NoticeVersions({ data, busy, blocked, write }: {
    data: AgentLibrary; busy: boolean; blocked: boolean; write: (action: AgentLibraryAction) => void;
}) {
    const [open, setOpen] = useState<{ id: string; step: Panel }>();
    const [reason, setReason] = useState("");
    const { versions, version_events: events = [] } = data;
    const latest = versions[0];
    // One submission at a time, and one release for each version.
    const releases = data.firm?.mine ?? [];
    const waiting = releases.some(row => row.state === "submitted");
    const shared = new Set(releases.filter(row => row.state === "approved").map(row => row.version));
    if (!latest) return <p>No version saved yet. Test the example, then save a private version.</p>;
    const show = (id: string, step: Panel) => {
        setReason("");
        setOpen({ id, step });
    };

    return <>
        {blocked && <p role="note">Save or discard your changes before restoring or copying a version.</p>}
        <VersionTimeline versions={versions.map(version => {
            const { id, state, revision } = version;
            const step = open?.id === id ? open.step : undefined;
            const label = " version " + revision;
            const choices: Step[] = state === "retired" || state === "withdrawn" ? [] : state === "suspended" ? ["resume", "retire"] : ["suspend", "retire"];
            return {
                id, version: revision, title: version.name, note: describe(version) + runLine(version), createdAt: version.created_at, current: version === latest,
                status: state === "suspended" ? "Suspended" : state === "retired" ? "Retired" : state === "withdrawn" ? "Withdrawn by an administrator" : version.shared ? "From your firm" : undefined,
                children: step === "submit" ? <ReasonForm id="release-summary" label="What it is for" action="Send for approval" minimum={10} maximum={300} busy={busy}
                    hint="Use 10–300 characters. Leave out client names." cancel={() => setOpen(undefined)}
                    submit={summary => write({ action: "submit", preset_id: id, summary })}>
                    <p>An administrator decides whether this workspace can use it. Colleagues see its name, “{version.name}”, its settings, what you write here and your email. Your private reviewer instructions, Matters and reviews are not shared.</p>
                </ReasonForm> : step ? <form className="space-y-3 rounded-xl border border-border p-4" onSubmit={event => {
                    event.preventDefault();
                    write({ action: step, preset_id: id, ...(reason.trim() && { reason: reason.trim() }) } as AgentLibraryAction);
                }}>
                    <p>{steps[step].effect}</p>
                    <div><FieldLabel htmlFor="version-reason">Reason{step !== "suspend" && " (optional)"}</FieldLabel>
                        <FormTextInput id="version-reason" autoFocus disabled={busy} maxLength={200} value={reason}
                            onChange={event => setReason(event.target.value)} />
                        <p className="mt-1 text-muted-foreground">Use 3–200 characters. Only you see it. Leave out client names.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <PillButtonUI type="submit" tone="black" className="agent-action"
                            disabled={busy || (step === "suspend" || reason.trim() ? reason.trim().length < 3 : false)}>{steps[step].confirm}</PillButtonUI>
                        <PillButtonUI type="button" tone="white" disabled={busy} onClick={() => setOpen(undefined)}>Cancel</PillButtonUI>
                    </div>
                </form> : <div className="flex flex-wrap gap-2">
                    {choices.map(choice => <PillButtonUI key={choice} tone="white" disabled={busy} aria-label={steps[choice].button + label}
                        onClick={() => show(id, choice)}>{steps[choice].button}</PillButtonUI>)}
                    {data.firm && !version.shared && version.workflow && (!state || state === "released") && !shared.has(revision) && !waiting && <PillButtonUI tone="white" disabled={busy}
                        aria-label={"Share" + label + " with your firm"} onClick={() => show(id, "submit")}>Share with firm</PillButtonUI>}
                    {state !== "suspended" && state !== "withdrawn" && (version !== latest || state === "retired") && <PillButtonUI tone="white" disabled={busy || blocked} aria-label={"Restore" + label + " as a new version"}
                        onClick={() => write({ action: "restore", revision: latest.revision, preset_id: id })}>Restore as new version</PillButtonUI>}
                    {state !== "withdrawn" && <PillButtonUI tone="white" disabled={busy || blocked} aria-label={"Copy" + label + " to a new draft"}
                        onClick={() => write({ action: "clone", revision: latest.revision, preset_id: id })}>Copy to new draft</PillButtonUI>}
                </div>,
            };
        })} />
        <FirmSubmissions data={data} busy={busy} write={write} />
        {versions.length > 1 && <VersionComparison data={data} busy={busy} write={write} />}
        {events.length > 0 && <section aria-label="Version history" className="space-y-2">
            <h3 className="font-medium">History</h3>
            <ol className="divide-y divide-border">{events.map(event => <li key={event.id} className="space-y-1 py-2">
                <p>Version {event.revision} {eventNames[event.event]}{event.source_revision ? (event.event === "adopted" ? ", release " : " from version ") + event.source_revision : ""}</p>
                {event.reason && <p>{event.reason}</p>}
                {testLine(event) && <p className="text-muted-foreground">{testLine(event)}</p>}
                <p className="text-muted-foreground">{event.actor ?? "Former member"} · <time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time></p>
            </li>)}</ol>
        </section>}
    </>;
}
