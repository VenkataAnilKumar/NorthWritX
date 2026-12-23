"use client";

import { useId, useState } from "react";
import type { NoticeTeam } from "@northwrit/contracts";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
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

export const draftingNames = {
    "work-product-drafting@1": "Work Product Drafting",
    "findings-drafting@1": "Findings Drafting",
};
export const criticNames = {
    "terms-critic@1": "Term Review",
    "completeness-critic@1": "Completeness Review",
};

export function NoticeTeamFields({ team, change, disabled }: {
    team: NoticeTeam; change: (next: NoticeTeam) => void; disabled?: boolean;
}) {
    const id = useId();
    return <fieldset disabled={disabled} className="min-w-0 space-y-3 text-sm">
        <legend className="font-medium">Drafting and review</legend>
        <div className="grid gap-4 md:grid-cols-2">
            <div className="min-w-0 space-y-1">
                <FieldLabel htmlFor={id + "-draft"}>Drafting specialist</FieldLabel>
                <select id={id + "-draft"} className={FORM_CONTROL_GLASS_CLASS} value={team.drafting}
                    onChange={event => change({ ...team, drafting: event.target.value as NoticeTeam["drafting"] })}>
                    {Object.entries(draftingNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
                <p className="text-muted-foreground">{team.drafting === "findings-drafting@1"
                    ? "Include the cited comparison without suggesting wording."
                    : "Suggest wording for counsel when the notice period exceeds the ceiling."}</p>
            </div>
            <div className="min-w-0 space-y-1">
                <FieldLabel htmlFor={id + "-critic"}>Review specialist</FieldLabel>
                <select id={id + "-critic"} className={FORM_CONTROL_GLASS_CLASS} value={team.critic}
                    onChange={event => change({ ...team, critic: event.target.value as NoticeTeam["critic"] })}>
                    {Object.entries(criticNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
                <p className="text-muted-foreground">Check claims, citations and the calculation. {team.critic === "completeness-critic@1"
                    ? "Stop if you report a missing schedule."
                    : "Flag any missing schedule you report for counsel."}</p>
            </div>
        </div>
        <div className="max-w-xs">
            <FieldLabel htmlFor={id + "-passes"}>Maximum preparation attempts</FieldLabel>
            <select id={id + "-passes"} value={team.max_passes} className={FORM_CONTROL_GLASS_CLASS}
                onChange={event => change({ ...team, max_passes: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}
            </select>
        </div>
        <p className="text-muted-foreground">Includes the first attempt. You must request each retry. A rejected draft requires a new review.</p>
    </fieldset>;
}

export function ContractTeam() {
    const [team, setTeam] = useState(defaultTeam);
    const draft = team.drafting === "findings-drafting@1" ? "findings" : "full";
    const critic = team.critic === "completeness-critic@1" ? "complete" : "terms";
    return <section className="space-y-5">
        <h2 className="font-serif text-2xl">Contract Review team</h2>
        <p>Evidence Review checks the two clauses you choose. Contract Review compares the amendment against your playbook.
            Choose who drafts and checks the report before you review it.</p>
        <NoticeTeamFields team={team} change={setTeam} />
        <p>These rule-based specialists use no AI model or external service. Confirm the team and evidence in the Matter.
            Only you can share the private draft.</p>
        <MatterDirectory contract team={`${draft}-${critic}-${team.max_passes}`} />
    </section>;
}
