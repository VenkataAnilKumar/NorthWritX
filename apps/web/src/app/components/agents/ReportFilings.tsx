"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, FileText, FolderPlus, FolderUp } from "lucide-react";
import type { FilingFolder, FilingFolders, FilingReport, ReportFiling } from "@northwrit/contracts";
import { loadFilingFolders } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { ConnectionHelp, DRIVE_APP } from "./DriveApp";
import AppRow from "./lobehub/Apps/AppRow";
import FolderTree, { NewFolderInput } from "./lobehub/Apps/FolderTree";
import ApprovalActions from "./lobehub/Approval/ApprovalActions";
import ApprovalCard from "./lobehub/Approval/ApprovalCard";
import { MarketFacts } from "./lobehub/Marketplace/MarketDetail";
import { catalogPath } from "./lobehub/Marketplace/paths";
import { useReportFilings } from "./useReportFilings";

const textLink = "inline-flex items-center gap-1.5 font-medium text-[var(--workspace-accent)] underline-offset-4 hover:underline";

const reasons: Record<NonNullable<ReportFiling["reason"]>, string> = {
    app_off: "Not filed. Google Drive filing was turned off.",
    report_changed: "Not filed. The report, its approval, its evidence or your access changed.",
    connection_changed: "Your Google Drive connection changed.",
    folder_changed: "Not filed. The folder’s name, sharing or availability changed after you approved.",
    rejected: "Not filed. Google Drive refused the file.",
    worker_failed: "Not filed. NorthWrit could not reach Google Drive.",
    unknown: "Google Drive didn’t confirm the file. It may or may not be there.",
    missing: "Google Drive has no copy of this report.",
    mismatch: "Google Drive has a file in this report’s place with different contents. Open the folder and check it.",
};
const unavailable: Record<NonNullable<FilingFolder["unavailable"]>, string> = {
    link: "Open to anyone with the link", shared_drive: "In a shared drive", read_only: "You can’t add files here", unknown: "Google won’t say who has access",
};
const outcomes: Record<ReportFiling["events"][number]["event"], string> = {
    prepared: "Ready for review", approved: "Approved", cancelled: "Cancelled", expired: "Review time ran out", sending: "Sending to Google Drive",
    filed: "Filed", blocked: "Stopped", check_requested: "Check requested", not_found: "No copy found", outcome_unknown: "Not confirmed",
    worker_failed: "NorthWrit could not finish",
};
const when = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
const audience = (people: string[]) => people.length ? "You, " + people.join(", ") : "Only you";

type Decision = "approve" | "cancel" | "check" | "renew";
const draftsPath = (report: FilingReport) => `/projects/${encodeURIComponent(report.project_id)}/drafts`;

/** Approved reports this reviewer can file. Every send needs its own approval of the exact file and folder. */
export function ReportFilings({ workspace }: { workspace: string }) {
    const { data, error, busy, change, refresh } = useReportFilings(workspace);
    const [choosing, setChoosing] = useState("");
    const heading = useRef<HTMLHeadingElement>(null);
    const act = async (action: Parameters<typeof change>[0]) => {
        if (await change(action)) setChoosing("");
        heading.current?.focus({ preventScroll: true });
    };
    const ready = data?.policy.enabled && data.connection.state === "ready";

    return <section aria-label="File to Google Drive" className="agent-paper">
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 @xl:px-7">
            <div className="min-w-0 flex-1 basis-60">
                <h3 ref={heading} tabIndex={-1} className="font-serif text-2xl outline-none">File to Google Drive</h3>
                <p className="text-muted-foreground">Reports you approved as the Matter’s reviewer. Nothing is sent until you approve the file and folder.</p>
            </div>
            <button type="button" className="agent-chip" disabled={busy} onClick={refresh}>Refresh filings</button>
        </header>
        <div className="space-y-3 px-3 pb-4 @xl:px-5">
            {error && <p role="alert" className="px-2">{error}</p>}
            {!data ? !error && <p role="status" className="px-2">Loading filings…</p> : <>
                {!ready && <p className="px-2">{!data.policy.enabled
                    ? <>{data.policy.can_manage ? "Allow Google Drive filing in " : "An administrator needs to allow Google Drive filing in "}
                        <Link className={textLink} href={catalogPath("apps", DRIVE_APP)}>LexHub</Link> first.</>
                    : <ConnectionHelp state={data.connection.state} />}</p>}
                {!data.reports.length && <p className="px-2">No approved reports to file. A report appears here after you approve it in its Matter.</p>}
                <ul>{data.reports.map(report => {
                    const { filing } = report;
                    const open = !filing || ["cancelled", "expired", "blocked"].includes(filing.state);
                    const choosable = open && ready && report.ready && !report.filed_by_other;
                    return <AppRow key={report.version_id} icon={FileText} name={report.title}
                        summary={<>{report.matter} · Revision {report.revision} · Approved {when(report.approved_at)}</>}
                        action={choosable && choosing !== report.version_id && <button type="button" className="agent-chip" disabled={busy}
                            aria-label={"Choose a folder for " + report.title} onClick={() => setChoosing(report.version_id)}>Choose folder</button>}>
                        {report.filed_by_other && <p>Another reviewer is filing this revision or has already filed it.</p>}
                        {open && !report.ready && !report.filed_by_other && <p>Its approval or evidence is no longer current. <Link className={textLink}
                            href={draftsPath(report)}>Open the Matter’s drafts</Link></p>}
                        {filing && <FilingState report={report} filing={filing} busy={busy}
                            decide={action => void act({ action, filing_id: filing.id, checkpoint: filing.checkpoint })} />}
                        {choosing === report.version_id && choosable && <FolderChoice workspace={workspace} busy={busy} cancel={() => setChoosing("")}
                            choose={folder => void act({ action: "prepare", version_id: report.version_id, approval_id: report.approval_id, folder })} />}
                    </AppRow>;
                })}</ul>
            </>}
        </div>
    </section>;
}

function FilingState({ report, filing, busy, decide }: { report: FilingReport; filing: ReportFiling; busy: boolean; decide: (action: Decision) => void }) {
    const { state, reason, destination: { account, folder, filename }, receipt } = filing;
    if (state === "review") return <ApprovalCard icon={FolderUp} who="Google Drive" subtitle="needs your approval" title={filing.resend ? "Send the same file again?" : "File " + report.title + "?"}
        source={{ href: draftsPath(report), label: "Open the Matter’s drafts" }}
        context={<>{report.matter} · Revision {report.revision}. Approve by {when(filing.expires_at)}.</>}
        actions={<ApprovalActions key={filing.checkpoint} loading={busy} approveLabel={"Approve and file in " + folder.name} rejectLabel="Don’t file it"
            onSubmit={choice => decide(choice === "approve" ? "approve" : "cancel")} />}>
        <MarketFacts facts={[["File", filename], ["Size", Math.max(1, Math.round(filing.size / 1024)) + " KB"], ["Google account", account],
            ["Folder", folder.is_new ? folder.name + " (new, in My Drive)" : folder.name], ["Who can open it", audience(folder.people)],
            ["File fingerprint", <code key="sha" className="text-[12px]">{filing.file_sha256}</code>]]} />
        {!!folder.people.length && <p>These people get access as soon as it’s filed.</p>}
    </ApprovalCard>;
    return <>
        {state === "filed" ? <p role="status">Filed in {folder.name}{receipt && <> · {when(receipt.at)}</>}{" "}
            {receipt?.url && <a className={textLink} href={receipt.url} target="_blank" rel="noopener noreferrer">
                Open in Google Drive <ArrowUpRight size={15} aria-hidden /></a>}</p>
        : <p role="status">{state === "queued" || state === "dispatching" ? filing.checking ? "Looking for the file in Google Drive…" : "Filing to Google Drive…"
            : state === "cancelled" ? "Cancelled. Nothing was sent." : state === "expired" ? "The 15 minutes to approve ran out. Nothing was sent."
            : state === "partial" && reason === "connection_changed" ? `${reasons.connection_changed} Reconnect ${account} to check this file.`
            : state === "blocked" && reason === "connection_changed" ? "Not filed. " + reasons.connection_changed : reason && reasons[reason]}</p>}
        {(state === "partial" || (state === "queued" && !filing.checking)) && <div className="flex flex-wrap gap-2">
            {state === "partial" && <button type="button" className="agent-chip" disabled={busy} onClick={() => decide("check")}>Check Google Drive</button>}
            {state === "partial" && reason === "missing" && <button type="button" className="agent-chip" disabled={busy} onClick={() => decide("renew")}>Review and send again</button>}
            {state === "queued" && <button type="button" className="agent-chip" disabled={busy} onClick={() => decide("cancel")}>Cancel filing</button>}
        </div>}
        <details><summary className="cursor-pointer text-muted-foreground">Filing history</summary>
            <ol className="mt-2 space-y-1">{filing.events.map(event => <li key={event.at + event.event}>{outcomes[event.event]} · {when(event.at)}</li>)}</ol>
        </details>
    </>;
}

const NEW = "new";

/** Folders are read from Google only after the reviewer asks to file. */
function FolderChoice({ workspace, busy, choose, cancel }: {
    workspace: string; busy: boolean; choose: (folder: { id: string } | { name: string }) => void; cancel: () => void;
}) {
    const [data, setData] = useState<FilingFolders>();
    const [error, setError] = useState("");
    const [selected, setSelected] = useState<string>();
    const [naming, setNaming] = useState(false);
    const [name, setName] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        loadFilingFolders(workspace, controller.signal).then(result => { if (!controller.signal.aborted) setData(result); })
            .catch(cause => { if (!controller.signal.aborted) setError(userFacingApiError(cause, "Could not load your folders.")); });
        return () => controller.abort();
    }, [workspace]);

    if (error) return <div role="alert">{error} <button type="button" className="agent-chip" onClick={cancel}>Close</button></div>;
    if (!data) return <p role="status">Loading your folders…</p>;
    const items = [...(name ? [{ id: NEW, name, details: "New folder in My Drive. Only you can open it." }] : []),
        ...data.folders.map(row => ({ id: row.id, name: row.name, blocked: row.unavailable && unavailable[row.unavailable], details: "Who can open files here: " + audience(row.people) }))];
    return <form aria-label="Choose a folder" className="space-y-3 rounded-xl border border-border p-4" onSubmit={event => {
        event.preventDefault();
        if (selected) choose(selected === NEW ? { name } : { id: selected });
    }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">Folders in {data.account}</p>
            {!naming && <button type="button" className="agent-chip" disabled={busy} onClick={() => setNaming(true)}><FolderPlus size={15} aria-hidden /> New folder</button>}
        </div>
        {naming && <NewFolderInput onCancel={() => setNaming(false)} onNamed={value => { setName(value); setSelected(NEW); setNaming(false); }} />}
        {items.length ? <FolderTree label={"Folders in " + data.account} items={items} selectedKey={selected} disabled={busy} onFolderClick={setSelected} />
            : <p>No folders yet. Name a new one.</p>}
        <p className="text-muted-foreground">Lists only folders NorthWrit made or you shared with it.{data.more && " The 50 most recent are shown."}</p>
        <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="agent-chip" disabled={busy} onClick={cancel}>Cancel</button>
            <button type="submit" className="agent-action" disabled={busy || !selected}>Review filing</button>
        </div>
    </form>;
}
