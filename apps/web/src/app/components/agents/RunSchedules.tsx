"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { AgentLibrary, NoticeSchedule, NoticeScheduleAction, NoticeSchedules } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { changeNoticeSchedule, loadNoticeSchedules } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "../ui/form-field";
import { runPath } from "./AgentActivity";
import ScheduledTaskRow from "./lobehub/AgentTasks/ScheduledTaskRow";
import SchedulerForm, { type ScheduleTiming } from "./lobehub/AgentTasks/SchedulerForm";
import { formatRunMoment, formatScheduleDescription } from "./lobehub/AgentTasks/scheduleText";

const stopped: Record<Exclude<NonNullable<NoticeSchedule["paused"]>, "owner">, string> = {
    access: "Stopped. You can no longer edit this Matter, or it was archived.",
    agent_withdrawn: "Stopped. An administrator has withdrawn part of this review.",
    version_unavailable: "Stopped. Its version was suspended, retired or withdrawn.",
    evidence_changed: "Stopped. The agreement, amendment or playbook changed. Start a new review in the Matter.",
    setup_changed: "Stopped. Its setup changed or was turned off. Enable it in the Matter, then resume.",
};
const outcomes: Record<NoticeSchedule["events"][number]["event"], string> = {
    saved: "Schedule saved", paused: "Paused", resumed: "Resumed", started: "Review started",
    waiting: "Skipped. The last review was still open", missed: "Missed. NorthWrit was unavailable for over an hour",
    failed: "Could not start. The next one still runs", stopped: "Stopped",
};
type Editing = { source_run: string; revision: number; timing: ScheduleTiming };

const newTiming = (): ScheduleTiming => ({ frequency: "weekdays", time: "09:00", day: null,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });

/** Reviews that start on their own. Each uses an enabled Matter setup and still waits for its owner's decision. */
export function RunSchedules({ workspace, activity }: { workspace: string; activity?: AgentLibrary }) {
    const [data, setData] = useState<NoticeSchedules>();
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<Editing>();
    const [removing, setRemoving] = useState("");
    const [reload, setReload] = useState(0);
    const active = useRef(true);
    const heading = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    // Load with the page, on its refresh, and when a review starts or a schedule stops. Its polling alone changes nothing here.
    const mark = activity && activity.recent[0]?.id + "-" + activity.schedules_stopped;
    useEffect(() => {
        if (!mark) return;
        const controller = new AbortController();
        loadNoticeSchedules(workspace, controller.signal).then(result => {
            if (controller.signal.aborted) return;
            setData(result);
            setError("");
        }).catch(cause => {
            if (!controller.signal.aborted) setError(userFacingApiError(cause, "Could not load your schedules."));
        });
        return () => controller.abort();
    }, [workspace, mark, reload]);

    async function change(action: NoticeScheduleAction, done: string) {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            const result = await changeNoticeSchedule(workspace, action);
            if (!active.current) return;
            setData(result);
            setEditing(undefined);
            setRemoving("");
            setMessage(done);
            heading.current?.focus({ preventScroll: true });
        } catch (cause) {
            if (active.current) setError(userFacingApiError(cause, "Could not confirm the change. Reload to check it."));
        } finally {
            if (active.current) setBusy(false);
        }
    }

    function save({ source_run, revision, timing: { frequency, time, time_zone, day } }: Editing) {
        const base = { action: "save" as const, source_run, revision, time, time_zone };
        void change(frequency === "weekly" || frequency === "monthly" ? { ...base, frequency, day: day ?? 1 } : { ...base, frequency }, "Schedule saved.");
    }

    const form = (edit: Editing) => <form className="space-y-4" aria-label="Schedule" onSubmit={event => { event.preventDefault(); save(edit); }}>
        {edit.revision === 0 && <div><FieldLabel htmlFor="schedule-setup">Enabled setup</FieldLabel>
            <select id="schedule-setup" autoFocus className={FORM_CONTROL_GLASS_CLASS + " h-10"} disabled={busy} value={edit.source_run}
                onChange={event => setEditing({ ...edit, source_run: event.target.value })}>
                {data?.setups.map(setup => <option key={setup.source_run} value={setup.source_run}>{setup.matter} · {setup.task}</option>)}
            </select>
        </div>}
        <SchedulerForm disabled={busy} value={edit.timing} onChange={timing => setEditing({ ...edit, timing })} />
        <div className="flex flex-wrap gap-2">
            <PillButtonUI type="submit" tone="black" className="agent-action" disabled={busy || !edit.timing.time}>Save schedule</PillButtonUI>
            <PillButtonUI type="button" tone="white" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</PillButtonUI>
        </div>
    </form>;

    return <section aria-label="Schedules" className="agent-paper">
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div className="min-w-0 flex-1 basis-60">
                <h3 ref={heading} tabIndex={-1} className="font-serif text-2xl outline-none">Schedules</h3>
                <p className="text-muted-foreground">Start an enabled Matter setup on its own. Each review stays private and waits for your decision.</p>
            </div>
            {!!data?.setups.length && !editing && <PillButtonUI tone="white" disabled={busy}
                onClick={() => setEditing({ source_run: data.setups[0].source_run, revision: 0, timing: newTiming() })}>Add schedule</PillButtonUI>}
        </header>
        {error && <div role="alert" className="px-5 pb-4">{error} <PillButtonUI tone="white" disabled={busy}
            onClick={() => { setEditing(undefined); setReload(n => n + 1); }}>Reload schedules</PillButtonUI></div>}
        {message && <p role="status" className="px-5 pb-4">{message}</p>}
        {!data ? !error && activity && <p role="status" className="px-5 pb-4">Loading schedules…</p> : <>
            {editing?.revision === 0 && <div className="border-t border-border px-5 py-4">{form(editing)}</div>}
            {!data.schedules.length && !data.setups.length && <p className="px-5 pb-4">Enable a Contract Review setup in a Matter first. Then you can schedule it here.</p>}
            {!data.schedules.length && !!data.setups.length && !editing && <p className="px-5 pb-4">Nothing is scheduled.</p>}
            <ul>{data.schedules.map(row => {
                const { source_run, revision, paused, next_at, project_id, time_zone } = row;
                const name = row.matter ? row.matter + " · " + row.task : "A Matter you can no longer edit";
                const target = { source_run, revision };
                return <ScheduledTaskRow key={source_run} title={name} cadence={formatScheduleDescription(row)}
                    health={!paused ? "scheduled" : paused === "owner" ? "paused" : "stopped"}
                    state={next_at ? <>Next <time dateTime={next_at}>{formatRunMoment(next_at, time_zone)}</time></>
                        : paused === "owner" ? "Paused by you." : paused && stopped[paused]}
                    actions={removing === source_run ? <>
                        <PillButtonUI tone="black" className="agent-action" autoFocus disabled={busy}
                            onClick={() => void change({ action: "delete", ...target }, "Schedule deleted. Its reviews stay in your runs.")}>Confirm delete</PillButtonUI>
                        <PillButtonUI tone="white" disabled={busy} onClick={() => setRemoving("")}>Cancel</PillButtonUI>
                    </> : editing?.source_run !== source_run && <>
                        {paused && project_id && <PillButtonUI tone="white" disabled={busy} aria-label={"Resume schedule for " + name}
                            onClick={() => void change({ action: "resume", ...target }, "Schedule resumed.")}>Resume</PillButtonUI>}
                        {!paused && <PillButtonUI tone="white" disabled={busy} aria-label={"Pause schedule for " + name}
                            onClick={() => void change({ action: "pause", ...target }, "Schedule paused.")}>Pause</PillButtonUI>}
                        {project_id && <PillButtonUI tone="white" disabled={busy} aria-label={"Edit schedule for " + name}
                            onClick={() => setEditing({ ...target, timing: { frequency: row.frequency, time: row.time, day: row.day, time_zone } })}>Edit</PillButtonUI>}
                        <PillButtonUI tone="white" disabled={busy} aria-label={"Delete schedule for " + name}
                            onClick={() => setRemoving(source_run)}>Delete</PillButtonUI>
                    </>}>
                    {editing?.revision === revision && editing.source_run === source_run && form(editing)}
                    {!!row.events.length && <details><summary className="cursor-pointer text-muted-foreground">Recent activity</summary>
                        <ol className="mt-2 space-y-1">{row.events.map(event => <li key={event.id}>
                            {outcomes[event.event]} · <time dateTime={event.due_at ?? event.at}>{formatRunMoment(event.due_at ?? event.at, time_zone)}</time>
                            {event.run && project_id && <> · <Link prefetch={false} className="font-medium text-[var(--workspace-accent)] underline-offset-4 hover:underline"
                                href={runPath({ ...event.run, agent: "contract", project_id })}>Open run</Link></>}
                        </li>)}</ol>
                    </details>}
                </ScheduledTaskRow>;
            })}</ul>
        </>}
    </section>;
}
