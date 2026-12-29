"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentComponent, NoticeTeam } from "@northwrit/contracts";
import {
    ArrowDownToLine, ArrowUpFromLine, BookOpenCheck, Crown, FileCheck2, FilePenLine, FileWarning, ListChecks,
    OctagonX, RotateCcw, UserRoundCheck, UsersRound, type LucideIcon,
} from "lucide-react";
import GroupProfile from "./lobehub/AgentGroup";
import GroupHeader from "./lobehub/AgentGroup/GroupHeader";
import GroupMember from "./lobehub/AgentGroup/GroupMember";
import ItemRow from "./lobehub/ProfileEditor/ItemRow";
import ToolListGroup from "./lobehub/ProfileEditor/ToolListGroup";
import { MatterDirectory } from "./MatterDirectory";
import { AttemptsField, criticNames, draftingNames, NoticeTeamFields, readTeam, teamCode, withdrawnChoices } from "./NoticeTeam";

type Member = {
    id: string; name: string; icon: LucideIcon; summary: string; fixed: boolean;
    receives: string; passes: string; stops: string; settings?: "drafting" | "critic";
};

// What each member receives, passes on and stops for. Keep this in step with the
// evidence check, report builder and critic in workProducts.noticeReview.ts.
export function teamMembers({ drafting, critic }: NoticeTeam): Member[] {
    const findings = drafting === "findings-drafting@1";
    const complete = critic === "completeness-critic@1";
    return [
        { id: "coordinator", name: "Master Agent", icon: Crown, fixed: true,
            summary: "Runs the members in this order.",
            receives: "The draft, two notice clauses and playbook rule you confirm in the Matter.",
            passes: "Only that evidence. Other Matter documents are not used.",
            stops: "The draft, a clause or the playbook rule changed after you confirmed it." },
        { id: "evidence", name: "Evidence Review", icon: FileCheck2, fixed: true,
            summary: "Checks the two notice clauses you select.",
            receives: "The original and amended notice sentences, with the document versions they came from.",
            passes: "Both sentences, once each is found in its own document.",
            stops: "A sentence is missing from its document or appears more than once." },
        { id: "contract", name: "Contract Review", icon: BookOpenCheck, fixed: true,
            summary: "Compares the amendment with your playbook limit.",
            receives: "Both checked sentences and your playbook rule.",
            passes: "The number of days above the limit, with its sources.",
            stops: "A sentence or rule does not state a plain number of days." },
        { id: "drafting", name: draftingNames[drafting], icon: FilePenLine, fixed: false, settings: "drafting",
            summary: findings ? "Prepares cited findings only." : "Prepares the report and suggests wording above the limit.",
            receives: "The comparison and its sources.",
            passes: findings ? "A private draft report without suggested wording."
                : "A private draft report, with wording for counsel when the notice period is above the limit.",
            stops: "The report cannot be prepared. You can request another attempt while any remain." },
        { id: "critic", name: criticNames[critic], icon: ListChecks, fixed: false, settings: "critic",
            summary: complete ? "Checks the report. Stops if you report a missing schedule."
                : "Checks the report. Flags a missing schedule you report.",
            receives: "The draft report and the comparison it came from.",
            passes: "The report, for your decision.",
            stops: "A number, citation or sentence differs from the evidence" + (complete ? ", or you report a missing schedule." : ".") },
    ];
}

const teamTab = "team";
const defaultCode = teamCode(readTeam()!);
function teamPath(tab: string, code: string) {
    return "/agents?view=teams" + (tab === teamTab ? "" : "&tab=" + tab) + (code === defaultCode ? "" : "&team=" + code);
}

export function LegalTeam({ tab: requested, link, withdrawn }: {
    tab: string | null; link: string | null; withdrawn?: AgentComponent[];
}) {
    const [team, setTeam] = useState(() => readTeam(link ?? undefined) ?? readTeam()!);
    const [invalid, setInvalid] = useState(() => readTeam(link ?? undefined) === null);
    const code = teamCode(team);
    const members = teamMembers(team);
    const member = members.find(({ id }) => id === requested);
    const active = member?.id ?? teamTab;
    const matters = useRef<HTMLElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const opened = useRef(active);

    // The choices belong to this page. Keep them in its address so a reload or a bookmark restores them.
    useEffect(() => {
        if ((link ?? defaultCode) !== code) window.history.replaceState(null, "", teamPath(active, code));
    }, [active, code, link]);

    // Opening a member from the list hides the link that had focus. The browser clears that focus later.
    useEffect(() => {
        if (opened.current === active) return;
        opened.current = active;
        const focused = document.activeElement;
        if (!focused || focused === document.body || focused.closest("[hidden]")) heading.current?.focus();
    }, [active]);

    function change(next: NoticeTeam) {
        setInvalid(false);
        setTeam(next);
    }

    const { max_passes: attempts, critic } = team;
    const stops: { icon: LucideIcon; title: string; description: string }[] = [
        { icon: OctagonX, title: "The report does not match the evidence", description: "It is withheld. Correct the inputs and start a new review." },
        critic === "completeness-critic@1"
            ? { icon: FileWarning, title: "You report a missing schedule", description: "No report is prepared until you start a new review with the gap addressed." }
            : { icon: FileWarning, title: "You report a missing schedule", description: "Work continues. The report flags the gap for counsel." },
        { icon: RotateCcw, title: attempts === 1 ? "The only attempt is used" : `${attempts} attempts are used`, description: "Start a new review to continue." },
    ];

    const blocked = withdrawnChoices(team, withdrawn);
    const group: ReactNode = <>
        <GroupHeader icons={members.slice(1).map(({ icon }) => icon)} title="Contract Review team"
            headingRef={member ? undefined : heading}
            description="Checks a contract’s notice period against your playbook and prepares a private report."
            tag="Rule-based · No model or external service"
            action={<button type="button" className="agent-action" disabled={blocked.length > 0} onClick={() => {
                matters.current?.scrollIntoView({ block: "start" });
                matters.current?.focus({ preventScroll: true });
            }}>Choose a Matter</button>} />
        {blocked.length > 0 && <p role="alert">An administrator has withdrawn {blocked.join(" and ")}. Choose another specialist before you start a review.</p>}
        <GroupMember title="Members" desc="They work in this order. Select a member to see its handoff or change its role." members={[
            ...members.map(({ id, name, icon, summary, fixed }) => ({ id, title: name, icon, description: summary,
                tag: fixed ? "Fixed" : "You choose", href: teamPath(id, code) })),
            { id: "you", title: "You", icon: UserRoundCheck, tag: "Approval",
                description: "Read the private report and decide whether to share it." },
        ]} />
        <AttemptsField team={team} change={change} />
        <ToolListGroup title="When work stops" rows={stops.map(row => <ItemRow key={row.title} {...row} />)} />
        <section ref={matters} tabIndex={-1} aria-label="Start with this team" className="scroll-mt-4 focus:outline-none">
            {!blocked.length && <MatterDirectory contract team={code} />}
        </section>
        <p className="text-muted-foreground">These choices apply to the next review you start. To test and save them, use{" "}
            <Link className="underline" href="/agents?view=builder">Agent Builder</Link>.</p>
    </>;

    return <GroupProfile activeId={active} groupId={teamTab} tabsLabel="Team members" group={group}
        tabs={[{ id: teamTab, title: "Team settings", icon: UsersRound, href: teamPath(teamTab, code) },
            ...members.map(({ id, name, icon }) => ({ id, title: name, icon, href: teamPath(id, code) }))]}
        notice={invalid && <p role="alert" className="pt-4">This team link isn’t valid. The default team is shown.</p>}
        member={member && <>
            <GroupHeader icons={[member.icon]} title={member.name} headingRef={heading} description={member.summary}
                tag={member.fixed ? "Fixed. This member cannot be changed." : "You choose who fills this role."} />
            {member.settings && <NoticeTeamFields team={team} change={change} attempts={false} only={member.settings} withdrawn={withdrawn} />}
            <ToolListGroup title="Handoff" rows={[
                <ItemRow key="receives" icon={ArrowDownToLine} title="Receives" description={member.receives} />,
                <ItemRow key="passes" icon={ArrowUpFromLine} title="Passes on" description={member.passes} />,
                <ItemRow key="stops" icon={OctagonX} title="Stops when" description={member.stops} />,
            ]} />
        </>} />;
}
