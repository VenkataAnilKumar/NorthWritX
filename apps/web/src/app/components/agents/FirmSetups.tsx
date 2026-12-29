import { useState, type ReactNode } from "react";
import type { AgentLibrary, AgentLibraryAction, FirmListing, FirmRelease } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { Share2 } from "lucide-react";
import { FieldLabel, FormTextInput } from "../ui/form-field";
import ItemRow from "./lobehub/ProfileEditor/ItemRow";
import ToolListGroup from "./lobehub/ProfileEditor/ToolListGroup";
import { criticNames, draftingNames, withdrawnChoices } from "./NoticeTeam";

type Change = (action: AgentLibraryAction) => Promise<boolean>;

export function setupSettings({ minimum_days, team }: Pick<FirmListing, "minimum_days" | "team">) {
    return [minimum_days ? "Minimum " + minimum_days + (minimum_days === 1 ? " day" : " days") : "Always prepares a report",
        draftingNames[team.drafting], criticNames[team.critic], "Up to " + team.max_passes + (team.max_passes === 1 ? " attempt" : " attempts"),
        team.comparison && "Change from the original period"].filter(Boolean).join(" · ");
}

/** Asks for the text a decision needs before sending it. */
export function ReasonForm({ id, label, hint, action, minimum, maximum, busy, submit, cancel, children }: {
    id: string; label: string; hint: string; action: string; minimum: number; maximum: number; busy: boolean;
    submit: (text: string) => void; cancel: () => void; children?: ReactNode;
}) {
    const [text, setText] = useState("");
    return <form className="space-y-3 rounded-xl border border-border p-4" onSubmit={event => {
        event.preventDefault();
        submit(text.trim());
    }}>
        {children}
        <div><FieldLabel htmlFor={id}>{label}</FieldLabel>
            <FormTextInput id={id} autoFocus disabled={busy} maxLength={maximum} value={text} onChange={event => setText(event.target.value)} />
            <p className="mt-1 text-muted-foreground">{hint}</p>
        </div>
        <div className="flex flex-wrap gap-2">
            <PillButtonUI type="submit" tone="black" className="agent-action" disabled={busy || text.trim().length < minimum}>{action}</PillButtonUI>
            <PillButtonUI type="button" tone="white" disabled={busy} onClick={cancel}>Cancel</PillButtonUI>
        </div>
    </form>;
}

/** Setups an administrator approved for this workspace. Renders nothing when there are none. */
export function FirmSetups({ data, busy, change }: { data: AgentLibrary; busy: boolean; change: Change }) {
    const listings = data.firm?.listings ?? [];
    if (!listings.length) return null;
    const installed = data.installed.includes("contract-notice@1");
    const revision = data.versions[0]?.revision ?? 0;
    return <div className="space-y-3">
        <ToolListGroup title="From your firm" desc="Contract Review setups an administrator approved. Using one saves a private copy as your next version."
            rows={listings.map(listing => {
                const { id, name, author, summary, adopted } = listing;
                const current = adopted?.release === listing.revision;
                const stopped = !!data.policy?.withdrawn.includes("notice-report@1") || withdrawnChoices(listing.team, data.policy?.withdrawn).length > 0
                    || (!!listing.team.comparison && !!data.policy?.withdrawn.includes("notice-change@1"));
                return <div key={id} className="space-y-2">
                    <ItemRow icon={Share2} title={name} description={summary}
                        tag={listing.mine ? "Shared by you" : current ? "Your version " + adopted.version : undefined}
                        action={!listing.mine && !current && <PillButtonUI tone="white" disabled={busy || !installed || !!data.draft || stopped}
                            aria-label={(adopted ? "Update " : "Use ") + name}
                            onClick={() => void change({ action: "adopt", revision, release_id: id })}>{adopted ? "Update" : "Use this setup"}</PillButtonUI>} />
                    <p className="text-muted-foreground">{setupSettings(listing)}</p>
                    <p className="text-muted-foreground">Release {listing.revision} · Shared by {author ?? "a former member"}</p>
                    {stopped && !current && !listing.mine && <p>An administrator has withdrawn part of this setup.</p>}
                </div>;
            })} />
        {!installed ? <p>Add Contract Review to My Agents to use one of these.</p>
            : data.draft && <p>Save or discard your draft in Agent Builder before using a shared setup.</p>}
    </div>;
}

const states: Record<FirmRelease["state"], string> = {
    submitted: "Waiting for approval", approved: "Approved", rejected: "Sent back", withdrawn: "Withdrawn", cancelled: "Cancelled",
};

/** The editor's own submissions and what happened to them. */
export function FirmSubmissions({ data, busy, write }: { data: AgentLibrary; busy: boolean; write: (action: AgentLibraryAction) => void }) {
    const mine = data.firm?.mine ?? [];
    if (!mine.length) return null;
    return <section aria-label="Shared with your firm" className="space-y-2">
        <h3 className="font-medium">Shared with your firm</h3>
        <ol className="divide-y divide-border">{mine.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div className="min-w-0">
                <p>{row.name} · Release {row.revision}{row.version ? " from version " + row.version : ""}</p>
                <p className="text-muted-foreground">{states[row.state]}{row.reason && " · " + row.reason}</p>
            </div>
            {row.state === "submitted" && <PillButtonUI tone="white" disabled={busy} aria-label={"Cancel sharing release " + row.revision}
                onClick={() => write({ action: "cancel_release", release_id: row.id })}>Cancel sharing</PillButtonUI>}
        </li>)}</ol>
    </section>;
}

/** Approve, send back or withdraw shared setups. Only administrators receive the rows. */
export function FirmReviews({ data, busy, change }: { data: AgentLibrary; busy: boolean; change: Change }) {
    const [open, setOpen] = useState("");
    // A decided row offers different actions, so its form closes with the decision.
    const decide = async (action: AgentLibraryAction) => { if (await change(action)) setOpen(""); };
    const reviews = data.firm?.reviews;
    if (!reviews) return null;
    return <section aria-label="Shared setups" className="space-y-3">
        <div>
            <h3 className="font-medium">Shared setups</h3>
            <p className="text-muted-foreground">Contract Review setups people want to share with this workspace. Private reviewer instructions and Matters are never included.</p>
        </div>
        {!reviews.length ? <p>No one has shared a setup yet.</p> : <ul className="divide-y divide-border">{reviews.map(row => <li key={row.id} className="space-y-2 py-3">
            <p className="font-medium">{row.name} · Release {row.revision}</p>
            <p>{row.summary}</p>
            <p className="text-muted-foreground">{setupSettings(row)}</p>
            <p className="text-muted-foreground">{states[row.state]} · Shared by {row.author ?? "a former member"} · {new Date(row.submitted_at).toLocaleString()}
                {row.decided_by && " · Decided by " + row.decided_by}{row.reason && " · " + row.reason}</p>
            {open === row.id ? row.state === "submitted" ? <ReasonForm id="release-reason" label="What needs to change" action="Send back" minimum={3} maximum={200} busy={busy}
                hint="Use 3–200 characters. The author sees this." cancel={() => setOpen("")}
                submit={reason => void decide({ action: "decide", release_id: row.id, decision: "reject", reason })} />
                : <ReasonForm id="release-reason" label="Reason" action="Withdraw setup" minimum={3} maximum={200} busy={busy}
                    hint="Use 3–200 characters. The author sees this." cancel={() => setOpen("")}
                    submit={reason => void decide({ action: "withdraw_release", release_id: row.id, reason })}>
                    <p>Everyone using this release stops. Their queued reviews stop and unshared reports are withheld. This cannot be undone. An earlier approved release is offered again.</p>
                </ReasonForm>
                : <div className="flex flex-wrap gap-2">
                    {row.state === "submitted" && <>
                        <PillButtonUI tone="black" className="agent-action" disabled={busy} aria-label={"Approve " + row.name}
                            onClick={() => void change({ action: "decide", release_id: row.id, decision: "approve" })}>Approve</PillButtonUI>
                        <PillButtonUI tone="white" disabled={busy} aria-label={"Send back " + row.name} onClick={() => setOpen(row.id)}>Send back</PillButtonUI>
                    </>}
                    {row.state === "approved" && <PillButtonUI tone="white" disabled={busy} aria-label={"Withdraw " + row.name + " release " + row.revision}
                        onClick={() => setOpen(row.id)}>Withdraw</PillButtonUI>}
                </div>}
        </li>)}</ul>}
    </section>;
}
