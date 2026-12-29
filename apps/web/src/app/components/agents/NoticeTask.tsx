import { useRef, useState } from "react";
import type { NoticeTeam } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { noticeTaskExample, parseNoticeTask, type NoticeProposal } from "@/app/lib/noticeProposal";
import { TABLE_CHECKBOX_CLASS } from "../shared/TablePrimitive";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS, FormTextInput } from "../ui/form-field";
import { ModalTextarea } from "../modals/ModalTextarea";
import { criticNames, draftingNames } from "./NoticeTeam";
import AgentBuilderWelcome from "./lobehub/AgentBuilder/AgentBuilderWelcome";
import { daysLabel } from "./NoticeComparison";

type Props = {
    days: string;
    team: NoticeTeam;
    busy: boolean;
    preview?: NoticeProposal;
    review: (proposal?: NoticeProposal) => void;
    apply: (days: string, team: NoticeTeam) => void;
};

function focusPreview(node: HTMLHeadingElement | null) {
    node?.focus();
}

function minimum(days: string) {
    if (!/^\d{1,3}$/.test(days)) return "Needs a whole number";
    return Number(days) === 0 ? "Always prepare" : daysLabel(Number(days)) + " above the limit";
}

export function NoticeTask({ days, team, busy, preview, review, apply }: Props) {
    const builderWelcome = process.env.NEXT_PUBLIC_AGENT_INBOX === "1";
    const [task, setTask] = useState("");
    const input = useRef<HTMLTextAreaElement>(null);
    const [adjustments, setAdjustments] = useState<{
        days?: string; drafting?: NoticeTeam["drafting"]; compare?: boolean;
    }>({});
    const suggestedDays = preview?.minimum ? String(preview.minimum.value) : days;
    const suggestedDrafting = preview?.drafting?.value ?? team.drafting;
    const suggestedComparison = !!(preview?.comparison || team.comparison);
    const nextDays = adjustments.days ?? suggestedDays;
    const compare = adjustments.compare ?? suggestedComparison;
    const nextTeam: NoticeTeam = {
        ...team,
        drafting: adjustments.drafting ?? suggestedDrafting,
        comparison: compare ? "notice-change@1" : undefined,
    };
    const fields = [
        { name: "Minimum excess", current: minimum(days), proposed: minimum(nextDays),
            source: preview?.minimum, adjusted: minimum(nextDays) !== minimum(suggestedDays) },
        { name: "Drafting", current: draftingNames[team.drafting], proposed: draftingNames[nextTeam.drafting],
            source: preview?.drafting, adjusted: nextTeam.drafting !== suggestedDrafting },
        { name: "Change from original", current: team.comparison ? "Included" : "Off",
            proposed: compare ? "Included" : "Off", source: preview?.comparison, adjusted: compare !== suggestedComparison },
    ];
    const valid = /^\d{1,3}$/.test(nextDays);
    const changed = !/^\d{1,3}$/.test(days) || Number(days) !== Number(nextDays) ||
        team.drafting !== nextTeam.drafting || !!team.comparison !== compare;

    function edit(value: string) {
        setTask(value);
        review(undefined);
    }

    function chooseExample(prompt: string) {
        if (busy || task || preview) return;
        edit(prompt);
        input.current?.focus();
    }

    return <section aria-label="Notice setup assistant" className="agent-paper min-w-0">
        <div className="grid items-start gap-5 @3xl:grid-cols-2">
            <div className="min-w-0 space-y-3">
                <FieldLabel htmlFor="notice-task">Describe a notice review</FieldLabel>
                <ModalTextarea id="notice-task" ref={input} value={task} rows={4} disabled={busy}
                    aria-describedby="notice-task-hint" placeholder="Show findings only."
                    onChange={event => edit(event.target.value)} />
                <p id="notice-task-hint" className="text-muted-foreground">
                    Use one sentence per setting. Your description stays in this editor. Only confirmed settings can be saved.
                </p>
                {preview && !preview.issues.length ? <fieldset disabled={busy} className="min-w-0 space-y-3">
                    <legend className="font-medium">Adjust proposed settings</legend>
                    <div>
                        <FieldLabel htmlFor="proposed-days">Proposed minimum days above the limit</FieldLabel>
                        <FormTextInput id="proposed-days" inputMode="numeric" value={nextDays} aria-invalid={!valid}
                            onChange={event => setAdjustments({ ...adjustments, days: event.target.value })} />
                        <p className="text-muted-foreground">Use 0 to always prepare a report.</p>
                    </div>
                    <div>
                        <FieldLabel htmlFor="proposed-drafting">Proposed drafting style</FieldLabel>
                        <select id="proposed-drafting" className={FORM_CONTROL_GLASS_CLASS} value={nextTeam.drafting}
                            onChange={event => setAdjustments({ ...adjustments, drafting: event.target.value as NoticeTeam["drafting"] })}>
                            {Object.entries(draftingNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                        </select>
                    </div>
                    <label className="flex items-center gap-2">
                        <input type="checkbox" className={TABLE_CHECKBOX_CLASS} checked={compare}
                            onChange={event => setAdjustments({ ...adjustments, compare: event.target.checked })} />
                        Compare with the original term
                    </label>
                </fieldset> : !preview && <div className="flex flex-wrap items-center gap-2">
                    <PillButtonUI tone="black" className="agent-action" disabled={busy || !task.trim()}
                        onClick={() => {
                            setAdjustments({});
                            review(parseNoticeTask(task));
                        }}>Review setup</PillButtonUI>
                    {!builderWelcome && !task && <PillButtonUI tone="white" disabled={busy}
                        onClick={() => chooseExample(noticeTaskExample)}>Use example</PillButtonUI>}
                </div>}
            </div>
            {builderWelcome && !task && !preview ? <AgentBuilderWelcome disabled={busy} onChoose={chooseExample} />
                : !preview ? <div className="agent-example space-y-2 rounded-2xl p-5">
                <h3>Supported sentences</h3>
                <ul className="list-disc space-y-1 pl-4">
                    <li>At least two days above the playbook limit.</li>
                    <li>Always prepare a report.</li>
                    <li>Show findings only.</li>
                    <li>Suggest wording.</li>
                    <li>Include the change from the original.</li>
                </ul>
                <p className="text-muted-foreground">Use 1–999 days or spell out one through ten. Choose one minimum and one drafting style, or leave either unchanged.</p>
            </div> : <div className="agent-example min-w-0 space-y-3 rounded-2xl p-5">
                <h3 tabIndex={-1} ref={focusPreview}>
                    {preview.issues.length ? "Clarify your request" : "Proposed settings"}
                </h3>
                {preview.issues.length ? <>
                    <p>Nothing has changed. Edit the highlighted wording and review again.</p>
                    <ul className="space-y-2">{preview.issues.map(({ phrase, message }, index) =>
                        <li key={index}>{phrase && <strong className="block font-medium">“{phrase}”</strong>}{message}</li>)}</ul>
                </> : <>
                    <dl className="agent-procedure">
                        {fields.map(({ name, current, proposed, source, adjusted }) => <div key={name}>
                            <dt>{name}</dt>
                            <dd>{current === proposed ? current + " (unchanged)" : <>From {current} to <strong>{proposed}</strong></>}</dd>
                            {adjusted ? <dd className="text-muted-foreground">Manually adjusted</dd>
                                : source && <dd className="text-muted-foreground">“{source.phrase}”</dd>}
                        </div>)}
                    </dl>
                    <p>{criticNames[team.critic]} and the attempt limit ({team.max_passes}) stay unchanged. The agreement, amendment and playbook rule are required. You decide whether to share the private report.</p>
                    {!valid ? <p role="alert">Use a whole number from 0 to 999 days.</p>
                        : !changed && <p>These settings already match your request.</p>}
                </>}
                <div className="flex flex-wrap items-center gap-2">
                    {!preview.issues.length && changed && valid && <PillButtonUI tone="black" className="agent-action" disabled={busy}
                        onClick={() => {
                            apply(nextDays, nextTeam);
                            setTask("");
                        }}>Apply changes</PillButtonUI>}
                    <PillButtonUI tone="white" disabled={busy} onClick={() => {
                        review(undefined);
                        input.current?.focus();
                    }}>Cancel preview</PillButtonUI>
                </div>
            </div>}
        </div>
    </section>;
}
