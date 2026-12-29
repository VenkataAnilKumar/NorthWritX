"use client";

import Link from "next/link";
import { type RefObject } from "react";
import { FolderUp } from "lucide-react";
import AppCatalog from "./lobehub/Apps/AppCatalog";
import AppDetail from "./lobehub/Apps/AppDetail";
import ConnectorAccounts from "./lobehub/Apps/ConnectorAccounts";
import { CardSection } from "./lobehub/Apps/MarketCard";
import ToolPermissionRow from "./lobehub/Apps/ToolPermissionRow";
import { CatalogFrame } from "./lobehub/Marketplace/CatalogLayout";
import { BackLink } from "./lobehub/Marketplace/MarketDetail";
import { catalogPath } from "./lobehub/Marketplace/paths";
import { useReportFilings } from "./useReportFilings";

export const DRIVE_APP = "google-drive-filing@1";
export const connectorSettings = "/settings/connectors";
const summary = "File an approved Contract Review report to a folder, once per revision";

/** Apps, one app's page and Connected Apps. They read NorthWrit's own records and ask Google for nothing. */
export function DriveApp({ view, listing, workspace, headingRef }: {
    view: "apps" | "connected"; listing: string | null; workspace: string; headingRef: RefObject<HTMLHeadingElement | null>;
}) {
    const { data, error, busy, change, refresh } = useReportFilings(workspace);
    const state = data?.connection.state;
    const connected = state === "ready" || state === "restricted";
    const problem = error && <p role="alert">{error} <button type="button" className="agent-chip" disabled={busy} onClick={refresh}>Try again</button></p>;

    if (view === "apps" && listing && listing !== DRIVE_APP) return <CatalogFrame><div>
        <BackLink href={catalogPath("apps")}>Back</BackLink>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">This app isn’t available</h2>
        <p className="text-muted-foreground">It may have been removed, or it isn’t offered to you in this workspace.</p>
    </div></CatalogFrame>;

    if (view === "apps" && listing) {
        const policy = data?.policy;
        return <AppDetail name="Google Drive" summary={summary} icon={FolderUp} backHref={catalogPath("apps")} headingRef={headingRef} connected={connected}
            action={policy?.enabled && state === "ready" && <Link className="agent-action" href="/agents?view=approvals">File a report</Link>}
            readme="The Matter’s reviewer files a report they approved. They check the file, account, folder and who can open it, then approve. If Google doesn’t answer, NorthWrit looks for the file and never sends it again without a new approval."
            facts={[["Developer", "Google"], ["Integrated by", "NorthWrit"], ["Category", "Documents"], ["Version", DRIVE_APP],
                ["What is sent", "The approved Word document"],
                ["Google access", "Files and folders NorthWrit made or you picked, unless you allowed more"],
                ["What stops it", "An edit, changed evidence, a changed folder, a new connection, lost access or 15 minutes without a decision"]]}>
            {problem}
            {!data ? !error && <p role="status">Loading app…</p> : <>
                <ConnectorAccounts manageHref={state === "unconfigured" ? undefined : connectorSettings}
                    empty={state === "unconfigured" ? "Google Drive isn’t set up on this server." : "Connect your own Google account to file reports."}
                    account={connected ? { name: data.connection.account ?? "Google account", details: "Only you use this account",
                        error: state === "restricted" ? "Can’t create files" : undefined } : undefined} />
                <CardSection title="Permission">
                    <ToolPermissionRow toolName="File an approved report" description="Creates one Word file in a folder the reviewer chooses"
                        permission={policy!.enabled ? "needs_approval" : "disabled"} disabled={busy || !policy!.can_manage}
                        onPermissionChange={next => void change({ action: "policy", enabled: next === "needs_approval", revision: policy!.revision })} />
                    <p className="text-muted-foreground">{!policy!.can_manage ? "Only an administrator can change this. " : ""}{policy!.enabled
                        ? "Turning it off stops filings that haven’t been sent. Files already in Google Drive stay there."
                        : "While it’s off, NorthWrit doesn’t contact Google for filing."}</p>
                    {policy!.can_manage && policy!.changed_at && <p className="text-muted-foreground">Last changed by {policy!.changed_by ?? "a former member"} on{" "}
                        <time dateTime={policy!.changed_at}>{new Date(policy!.changed_at).toLocaleString()}</time></p>}
                </CardSection>
            </>}
        </AppDetail>;
    }

    return <AppCatalog connected={view === "connected"} title={view === "apps" ? "Apps" : "Connected Apps"} headingRef={headingRef} error={problem}
        manageHref={connectorSettings} description={view === "apps"
            ? "What NorthWrit can do in other services. An administrator allows each one, and each person uses their own account."
            : "Your own accounts that LexHub apps use in this workspace. Only you see this list."}
        apps={data && [{ id: DRIVE_APP, name: "Google Drive", category: "Documents", connected, icon: FolderUp, href: catalogPath("apps", DRIVE_APP),
            summary: view === "apps" ? summary : [data.connection.account, state === "restricted" ? "can’t create files" : !data.policy.enabled && "filing is off"].filter(Boolean).join(" · ") }]}
        empty={<ConnectionHelp state={state ?? "ready"} />}>
        {view === "connected" && <p className="text-muted-foreground">Other connections, such as Gmail and Calendar, are in{" "}
            <Link className="underline underline-offset-4" href={connectorSettings}>Settings → Connectors</Link>.</p>}
    </AppCatalog>;
}

export function ConnectionHelp({ state }: { state: "unconfigured" | "disconnected" | "restricted" | "ready" }) {
    if (state === "ready") return null;
    if (state === "unconfigured") return <>Google Drive isn’t set up on this server.</>;
    return <>{state === "disconnected" ? "Connect Google Drive in " : "Allow Google Drive to create files in "}
        <Link className="font-medium text-[var(--workspace-accent)] underline-offset-4 hover:underline" href={connectorSettings}>Settings → Connectors</Link> first.</>;
}
