import Link from "next/link";
import type { AgentComponent, NoticeTeam } from "@northwrit/contracts";
import { ToggleSwitchUI } from "@northwrit/ui";
import { BookOpenCheck, FileCheck2, FilePenLine, ListChecks } from "lucide-react";
import { buildAgentProfileTabPath } from "./lobehub/AgentProfile/tabOptions";
import ItemRow from "./lobehub/ProfileEditor/ItemRow";
import ToolListGroup from "./lobehub/ProfileEditor/ToolListGroup";
import { criticNames, draftingNames } from "./NoticeTeam";

/** What each specialist does in a review. Only a step the worker can leave out has a switch. */
export function NoticeTools({ team, withdrawn, disabled, change }: {
    team: NoticeTeam; withdrawn?: AgentComponent[]; disabled: boolean; change: (comparison: boolean) => void;
}) {
    const stopped = !!withdrawn?.includes("notice-change@1");
    const included = !!team.comparison;
    const wording = team.drafting === "work-product-drafting@1";
    return <>
        <ToolListGroup title="Evidence Review" rows={[
            <ItemRow key="clauses" icon={FileCheck2} title="Read the two clauses" tag="Required"
                description="Finds the exact wording you chose in the pinned document versions." />,
            <ItemRow key="rule" icon={FileCheck2} title="Read the playbook rule" tag="Required"
                description="Reads the one rule you chose. No other playbook content is used." />,
        ]} />
        <ToolListGroup title="Contract Review" rows={[
            <ItemRow key="limit" icon={BookOpenCheck} title="Compare with the limit" tag="Required"
                description="Counts the days above the playbook limit." />,
            <ItemRow key="change" icon={BookOpenCheck} title="Change from the original period"
                description={stopped ? "Withdrawn by an administrator."
                    : "Adds the difference between the original and amended notice periods to the report."}
                action={<ToggleSwitchUI checked={included} disabled={disabled || (stopped && !included)} className="text-foreground"
                    aria-label="Include change from the original notice period" onCheckedChange={change}>{included ? "On" : "Off"}</ToggleSwitchUI>} />,
        ]} />
        <ToolListGroup title={draftingNames[team.drafting]} rows={[
            <ItemRow key="report" icon={FilePenLine} title="Prepare the private report" tag="Required"
                description="Writes the findings with their sources. Only you can see the report." />,
            <ItemRow key="wording" icon={FilePenLine} title="Suggest replacement wording" tag={wording ? "On" : "Off"}
                description={wording ? "Applies when the period is above the limit. Findings Drafting leaves it out."
                    : "Findings Drafting never suggests wording. Work Product Drafting does."} />,
        ]} />
        <ToolListGroup title={criticNames[team.critic]} rows={[
            <ItemRow key="check" icon={ListChecks} title="Check the report" tag="Required"
                description="Rejects a report that does not match its sources." />,
        ]} />
        <p className="text-muted-foreground">To change the wording step, <Link className="font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
            href={buildAgentProfileTabPath("skills")}>choose a drafting specialist</Link>. No specialist can save to a Matter, send a message or use an outside service.</p>
    </>;
}
