"use client";

import { useMemo } from "react";
import type { AgentLibrary, NoticeTeam } from "@northwrit/contracts";
import { BookOpenCheck, FileCheck2, FilePenLine, Files, ListChecks, OctagonX, Split, UserRoundCheck } from "lucide-react";
import { daysLabel } from "./NoticeComparison";
import { criticNames, draftingNames } from "./NoticeTeam";
import { WorkflowCanvas } from "./sim/WorkflowCanvas";
import type { WorkflowBlock } from "./sim/workflow-data";

export type NoticeStep = "evidence" | "check" | "compare" | "rule" | "draft" | "critic" | "decision";
type Settings = { days: string; team: NoticeTeam };
type Result = NonNullable<AgentLibrary["draft"]>["result"];

// Follows the order the server applies: a missing schedule stops a completeness
// review first, then the minimum days are checked, then a report is prepared.
export function noticeBlocks({ days, team }: Settings): WorkflowBlock[] {
    const complete = team.critic === "completeness-critic@1";
    const minimum = /^\d{1,3}$/.test(days) ? Number(days) : null;
    const stops = [
        ...(complete ? [{ title: "Schedule missing", value: "Stop", target: "stopped" }] : []),
        ...(minimum === null ? [{ title: "Minimum days", value: "Not set" }]
            : minimum > 0 ? [{ title: `Under ${daysLabel(minimum)} above limit`, value: "Stop", target: "stopped" }] : []),
    ];
    return [
        { id: "evidence", name: "Matter evidence", Icon: Files, typeLabel: "Start", rows: [
            { title: "Agreement clause", value: "Required" }, { title: "Amendment clause", value: "Required" },
            { title: "Playbook rule", value: "Required" },
        ] },
        { id: "check", name: "Evidence Review", Icon: FileCheck2, typeLabel: "Fixed", rows: [{ title: "Checks", value: "Both clauses" }] },
        { id: "compare", name: "Contract Review", Icon: BookOpenCheck, typeLabel: "Check", rows: [
            { title: "Compared with", value: "Playbook limit" },
            { title: "Change from original", value: team.comparison ? "Included" : "Left out" },
        ] },
        { id: "rule", name: "Report rule", Icon: Split, typeLabel: "Condition", rows: [
            ...stops, { title: stops.length ? "Otherwise" : "Always", value: "Prepare report" },
        ] },
        ...(stops.some(stop => "target" in stop) ? [{ id: "stopped", name: "No report", Icon: OctagonX, rows: [], endOf: "rule" }] : []),
        { id: "draft", name: draftingNames[team.drafting], Icon: FilePenLine, rows: [
            { title: "Proposed wording", value: team.drafting === "findings-drafting@1" ? "Left out" : "Suggested" },
        ] },
        { id: "critic", name: criticNames[team.critic], Icon: ListChecks, rows: [
            ...(complete ? [] : [{ title: "Missing schedule", value: "Flagged" }]),
            { title: "Attempts", value: team.max_passes === 1 ? "1" : "Up to " + team.max_passes },
        ] },
        { id: "decision", name: "Your decision", Icon: UserRoundCheck, typeLabel: "Approval", rows: [
            { title: "Shared", value: "Only if you choose" },
        ] },
    ];
}

/** The lines the saved sample test followed. */
export function noticePath(blocks: WorkflowBlock[], result?: Result | false): string[] {
    if (!result) return [];
    const start = ["evidence:next", "check:next", "compare:next"];
    if (result.status === "passed") return [...start, "rule:next", "draft:next", "critic:next"];
    const rows = blocks.find(block => block.id === "rule")!.rows;
    const row = rows.findIndex(item => item.target && (item.title === "Schedule missing") === (result.status === "missing_schedule"));
    return row < 0 ? [] : [...start, "rule:" + row];
}

export default function NoticeCanvas({ days, team, result, selected, select, disabled }: Settings & {
    result?: Result | false; selected?: NoticeStep; select: (step: NoticeStep) => void; disabled: boolean;
}) {
    const { drafting, critic, max_passes, comparison } = team;
    const blocks = useMemo(() => noticeBlocks({ days, team: { drafting, critic, max_passes, comparison } }),
        [days, drafting, critic, max_passes, comparison]);
    const path = useMemo(() => noticePath(blocks, result), [blocks, result]);
    return <WorkflowCanvas label="Contract Review steps" blocks={blocks} runPath={path} selectedId={selected}
        disabled={disabled} onSelect={id => select(id as NoticeStep)} />;
}
