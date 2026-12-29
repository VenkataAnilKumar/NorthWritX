"use client";

import { useId, useState } from "react";
import type { AgentComponent, NoticeTeam } from "@northwrit/contracts";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { BookOpenCheck, FileCheck2, FilePenLine, ListChecks, UserRoundCheck } from "lucide-react";
import { AgentPageIntro } from "./AgentPageIntro";
import { MatterDirectory } from "./MatterDirectory";

const defaultTeam: NoticeTeam = {
    drafting: "work-product-drafting@1", critic: "terms-critic@1", max_passes: 3,
};

// Carry only the choices between pages. The Matter and its evidence are selected separately.
export function readTeam(value?: string | string[]): NoticeTeam | null {
    if (value === undefined) return defaultTeam;
    if (typeof value !== "string") return null;
    const match = /^(full|findings)-(terms|complete)-([1-5])$/.exec(value);
    if (!match) return null;
    return {
        drafting: match[1] === "full" ? "work-product-drafting@1" : "findings-drafting@1",
        critic: match[2] === "terms" ? "terms-critic@1" : "completeness-critic@1",
        max_passes: Number(match[3]),
    };
}

export function teamCode({ drafting, critic, max_passes }: NoticeTeam) {
    return `${drafting === "findings-drafting@1" ? "findings" : "full"}-${critic === "completeness-critic@1" ? "complete" : "terms"}-${max_passes}`;
}

export const draftingNames = {
    "work-product-drafting@1": "Work Product Drafting",
    "findings-drafting@1": "Findings Drafting",
};
export const criticNames = {
    "terms-critic@1": "Term Review",
    "completeness-critic@1": "Completeness Review",
};

/** The chosen specialists an administrator has withdrawn. */
export function withdrawnChoices({ drafting, critic }: NoticeTeam, withdrawn: AgentComponent[] = []) {
    return [withdrawn.includes(drafting) && draftingNames[drafting], withdrawn.includes(critic) && criticNames[critic]]
        .filter(name => name !== false);
}

type TeamFieldProps = { team: NoticeTeam; change: (next: NoticeTeam) => void; disabled?: boolean };

export function AttemptsField({ team, change, disabled }: TeamFieldProps) {
    const id = useId();
    return <div className="space-y-3 text-sm">
        <div className="max-w-xs">
            <FieldLabel htmlFor={id}>Maximum preparation attempts</FieldLabel>
            <select id={id} value={team.max_passes} disabled={disabled} className={FORM_CONTROL_GLASS_CLASS}
                onChange={event => change({ ...team, max_passes: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}
            </select>
        </div>
        <p className="text-muted-foreground">Includes the first attempt. You must request each retry. A rejected draft requires a new review.</p>
    </div>;
}

export function NoticeTeamFields({ team, change, disabled, attempts = true, only, withdrawn }: TeamFieldProps & {
    withdrawn?: AgentComponent[]; attempts?: boolean; only?: "drafting" | "critic";
}) {
    const id = useId();
    const options = (names: Record<string, string>) => Object.entries(names).map(([key, name]) => {
        const unavailable = withdrawn?.some(item => item === key);
        return <option key={key} value={key} disabled={unavailable}>{unavailable ? name + " (withdrawn)" : name}</option>;
    });
    const blocked = withdrawnChoices(team, withdrawn);
    return <fieldset disabled={disabled} className="min-w-0 space-y-3 text-sm">
        <legend className={only ? "sr-only" : "font-medium"}>Drafting and review</legend>
        <div className={only ? undefined : "grid gap-4 md:grid-cols-2"}>
            {only !== "critic" && <div className="min-w-0 space-y-1">
                <FieldLabel htmlFor={id + "-draft"}>Drafting specialist</FieldLabel>
                <select id={id + "-draft"} className={FORM_CONTROL_GLASS_CLASS} value={team.drafting}
                    onChange={event => change({ ...team, drafting: event.target.value as NoticeTeam["drafting"] })}>
                    {options(draftingNames)}
                </select>
                <p className="text-muted-foreground">{team.drafting === "findings-drafting@1"
                    ? "Include the cited comparison without suggesting wording."
                    : "Suggest wording for counsel when the notice period exceeds the ceiling."}</p>
            </div>}
            {only !== "drafting" && <div className="min-w-0 space-y-1">
                <FieldLabel htmlFor={id + "-critic"}>Review specialist</FieldLabel>
                <select id={id + "-critic"} className={FORM_CONTROL_GLASS_CLASS} value={team.critic}
                    onChange={event => change({ ...team, critic: event.target.value as NoticeTeam["critic"] })}>
                    {options(criticNames)}
                </select>
                <p className="text-muted-foreground">Check claims, citations and the calculation. {team.critic === "completeness-critic@1"
                    ? "Stop if you report a missing schedule."
                    : "Flag any missing schedule you report for counsel."}</p>
            </div>}
        </div>
        {blocked.length > 0 && <p role="alert">An administrator has withdrawn {blocked.join(" and ")}. Choose another specialist.</p>}
        {attempts && <AttemptsField team={team} change={change} />}
    </fieldset>;
}

export function ContractTeam() {
    const [team, setTeam] = useState(defaultTeam);
    const draft = team.drafting === "findings-drafting@1" ? "findings" : "full";
    const critic = team.critic === "completeness-critic@1" ? "complete" : "terms";
    const steps = [
        { icon: FileCheck2, title: "Evidence Review", detail: "Check the two notice clauses you select." },
        { icon: BookOpenCheck, title: "Contract Review", detail: "Compare the amendment with your playbook limit." },
        { icon: FilePenLine, title: draftingNames[team.drafting], detail: draft === "full"
            ? "Suggest wording if the notice period exceeds the limit." : "Prepare cited findings only." },
        { icon: ListChecks, title: criticNames[team.critic], detail: critic === "complete"
            ? "Stop if you report a missing schedule." : "Flag a reported missing schedule for counsel." },
        { icon: UserRoundCheck, title: "Your decision", detail: "Inspect the private report and decide whether to share it." },
    ];
    return <section className="space-y-5">
        <AgentPageIntro title="Contract Review team" description="Choose who drafts and checks the report before you open a Matter." />
        <div className="agent-studio grid items-start gap-5 @4xl:grid-cols-2">
            <section className="agent-paper space-y-4">
                <h3>Configure specialists</h3>
                <NoticeTeamFields team={team} change={setTeam} />
            </section>
            <section className="agent-paper" aria-label="Review sequence">
                <h3>Review sequence</h3>
                <ol className="agent-sequence">
                    {steps.map(({ icon: Icon, title, detail }, index) => <li key={index}>
                        <span><Icon size={18} aria-hidden /></span>
                        <div><p className="font-medium">{title}</p><p className="text-muted-foreground">{detail}</p></div>
                    </li>)}
                </ol>
                <p className="agent-example mt-5 rounded-xl px-4 py-3 text-[13px]" role="status">
                    {team.max_passes === 1 ? "One preparation attempt" : "Up to " + team.max_passes + " preparation attempts"} · Rule-based · No model or external service
                </p>
            </section>
        </div>
        <div className="agent-paper agent-team-matters p-5 @xl:p-7">
            <MatterDirectory contract team={teamCode(team)} />
        </div>
    </section>;
}
