"use client";

import { useState, type ReactNode } from "react";
import type { AgentComponent, AgentLibraryAction, AgentPolicy } from "@northwrit/contracts";
import { FilePenLine, GraduationCap, ListChecks, ShieldCheck, Wrench, type LucideIcon } from "lucide-react";
import { PillButtonUI, ToggleSwitchUI } from "@northwrit/ui";
import GroupHeader from "./lobehub/AgentGroup/GroupHeader";
import ItemRow from "./lobehub/ProfileEditor/ItemRow";
import ToolListGroup from "./lobehub/ProfileEditor/ToolListGroup";
import { criticNames, draftingNames } from "./NoticeTeam";

export const componentNames: Record<AgentComponent, string> = {
    "notice-report@1": "Notice period comparison", "notice-change@1": "Change from the original period", ...draftingNames, ...criticNames,
};

const groups: { title: string; desc: string; icon: LucideIcon; items: { id: AgentComponent; description: string }[] }[] = [
    { title: "Skill", desc: "Withdraw it to stop every Contract Review.", icon: GraduationCap, items: [
        { id: "notice-report@1", description: "Compares an amended notice period with the limit in a playbook." },
    ] },
    { title: "Drafting specialists", desc: "Contract Review needs at least one.", icon: FilePenLine, items: [
        { id: "work-product-drafting@1", description: "Prepares the report and suggests wording above the limit." },
        { id: "findings-drafting@1", description: "Prepares cited findings without suggested wording." },
    ] },
    { title: "Review specialists", desc: "Contract Review needs at least one.", icon: ListChecks, items: [
        { id: "terms-critic@1", description: "Checks the report. Flags a missing schedule the reviewer reports." },
        { id: "completeness-critic@1", description: "Checks the report. Stops if the reviewer reports a missing schedule." },
    ] },
    { title: "Tools", desc: "Optional steps. Contract Review can run without them.", icon: Wrench, items: [
        { id: "notice-change@1", description: "Adds the difference between the original and amended notice periods to the report." },
    ] },
];
const order = groups.flatMap(({ items }) => items.map(({ id }) => id));

const names = (ids: AgentComponent[]) =>
    new Intl.ListFormat("en", { type: "conjunction" }).format(ids.map(id => componentNames[id]));

/** What stops working while these parts are withdrawn. Null if a review can still run. */
function blockedReason(withdrawn: AgentComponent[]) {
    if (withdrawn.includes("notice-report@1")) return "No one can start, test or share a Contract Review.";
    const unavailable = groups.filter(({ title }) => title.endsWith("specialists")).filter(({ items }) => items.every(({ id }) => withdrawn.includes(id)));
    return unavailable.length ? "Contract Review cannot run without " + unavailable.map(({ title }) =>
        title === "Drafting specialists" ? "a drafting specialist" : "a review specialist").join(" and ") + "." : null;
}

function describeChange(before: AgentComponent[], after: AgentComponent[]) {
    const withdrew = order.filter(id => after.includes(id) && !before.includes(id));
    const restored = order.filter(id => before.includes(id) && !after.includes(id));
    return [withdrew.length && "Withdrew " + names(withdrew), restored.length && "Restored " + names(restored)]
        .filter(Boolean).join(". ") + ".";
}

export function AgentPermissions({ policy, busy, change, children }: {
    /** Shown before the change history. */
    children?: ReactNode;
    policy?: AgentPolicy; busy: boolean; change: (action: AgentLibraryAction) => Promise<boolean>;
}) {
    const saved = policy?.withdrawn ?? [];
    const [withdrawn, setWithdrawn] = useState(saved);
    const manage = !!policy?.can_manage;
    const added = order.filter(id => withdrawn.includes(id) && !saved.includes(id));
    const dirty = added.length > 0 || saved.some(id => !withdrawn.includes(id));
    const reason = blockedReason(withdrawn);
    const history = policy?.history ?? [];

    return <div className="space-y-5">
        <GroupHeader icons={[ShieldCheck]} title="Permissions"
            description="Which parts of Contract Review people in this workspace can use."
            tag={manage ? "Applies to everyone in this workspace" : "View only"} />
        {!manage && <p>Only owners and administrators of a firm workspace can change these.</p>}
        {groups.map(({ title, desc, icon, items }) => <ToolListGroup key={title} title={title} desc={desc} rows={items.map(({ id, description }) => {
            const allowed = !withdrawn.includes(id);
            const state = allowed ? "Allowed" : "Withdrawn";
            return <ItemRow key={id} icon={icon} title={componentNames[id]} description={description} tag={manage ? undefined : state}
                action={manage && <ToggleSwitchUI checked={allowed} disabled={busy} aria-label={"Allow " + componentNames[id]}
                    className="text-foreground" onCheckedChange={next => setWithdrawn(current =>
                        next ? current.filter(item => item !== id) : [...current, id])}>{state}</ToggleSwitchUI>} />;
        })} />)}
        {reason && <p role={manage ? "status" : undefined}>{reason}</p>}
        {manage && <>
            <section aria-label="Save changes" className="space-y-3">
                <p>{!dirty ? "No unsaved changes." : describeChange(saved, withdrawn).replace(/^Withdrew/, "Withdraw").replace("Restored", "Restore")}
                    {added.length > 0 && " Reviews that use them stop, and their unshared reports are withheld. Saved reports stay in the Matter."}</p>
                <div className="flex flex-wrap gap-2">
                    <PillButtonUI tone="black" className="agent-action" disabled={busy || !dirty}
                        onClick={() => void change({ action: "policy", policy_revision: policy!.revision, withdrawn })}>Save permissions</PillButtonUI>
                    {dirty && <PillButtonUI tone="white" disabled={busy} onClick={() => setWithdrawn(saved)}>Discard changes</PillButtonUI>}
                </div>
            </section>
            {children}
            <section aria-label="Recent changes" className="space-y-2">
                <h3 className="font-medium">Recent changes</h3>
                {!history.length ? <p className="text-muted-foreground">Nothing has been withdrawn in this workspace.</p>
                    : <ol className="divide-y divide-border">{history.slice(0, 10).map((entry, index) => <li key={entry.revision} className="py-2">
                        <p>{describeChange(history[index + 1]?.withdrawn ?? [], entry.withdrawn)}</p>
                        <p className="text-muted-foreground">{entry.changed_by ?? "Former member"} · <time dateTime={entry.changed_at}>
                            {new Date(entry.changed_at).toLocaleString()}</time></p>
                    </li>)}</ol>}
            </section>
        </>}
    </div>;
}
