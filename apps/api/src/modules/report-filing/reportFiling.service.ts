import { createHash } from "node:crypto";
import { z } from "zod";
import type { FilingFolder, FilingFolders, ReportFilingAction, ReportFilings } from "@northwrit/contracts";
import type { Db, DbJobHandler } from "../../lib/dbq/types";
import type { ConnectorOwner } from "../../lib/connectorOwner";
import { recordAudit } from "../../lib/audit";
import { dbJobsEnabled } from "../../lib/dbq/runner";
import { failure, internalFailure, ok, type ServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { PERSONAL_WORKSPACE } from "../../lib/workspace";
import { driveFilingAccess, getGoogleDriveStatus } from "../../lib/integrations/googleDrive";
import { createFilingFolder, driveAccount, findFiledCopy, listFilingFolders, readFilingFolder, reserveDriveIds, uploadFiledCopy,
} from "../../lib/integrations/googleDriveFiling";
import { GoogleDriveUserError } from "../../lib/integrations/googleDriveHttp";
import { renderApprovedWorkProduct } from "../work-products/workProducts.service";

type Actor = { userId: string; userEmail?: string; workspace: string };
const id = z.string().uuid();
const filing = { filing_id: id, checkpoint: z.string().regex(/^[a-f0-9]{64}$/) };
const command = z.discriminatedUnion("action", [
    z.object({ action: z.literal("policy"), enabled: z.boolean(), revision: z.number().int().min(0) }).strict(),
    z.object({ action: z.literal("prepare"), version_id: id, approval_id: id, folder: z.union([
        z.object({ id: z.string().regex(/^[\w-]{10,200}$/) }).strict(),
        z.object({ name: z.string().trim().min(1).max(100).regex(/^[^\u0000-\u001f\u007f\uD800-\uDFFF]+$/u) }).strict(),
    ]) }).strict(),
    z.object({ action: z.enum(["approve", "cancel", "check", "renew"]), ...filing }).strict(),
]) satisfies z.ZodType<ReportFilingAction>;

const conflicts: Record<string, string> = {
    policy_changed: "This setting changed. Refresh and try again.",
    report_changed: "The report, its approval or its evidence changed. Refresh and check the report in its Matter.",
    connection_changed: "Your Google Drive connection changed. Check it in Settings → Connectors, then review the filing again.",
    already_filing: "This revision is already filed or being filed.",
};
const appOff = () => failure("forbidden", "Google Drive filing is turned off in this workspace.", "app_off");
const notConnected = () => failure("conflict", "Connect Google Drive in Settings → Connectors and allow it to create files.", "drive_not_ready");

function rpcFailure(error: { code?: string; message?: string }): ServiceFailure {
    if (error.code === "NW403") return appOff();
    if (error.code === "P0002") return failure("not_found", "This filing is unavailable in your workspace.");
    if (error.code === "55P03") return failure("conflict", "The report is busy. Try again in a moment.");
    if (error.code === "P0001") return failure("conflict", conflicts[error.message ?? ""] ?? "This filing changed. Refresh and review it again.");
    return internalFailure(error);
}

/** Google's own refusals have fixed messages for the person. Anything else is a fault to report. */
function driveFailure(error: unknown): ServiceFailure {
    return error instanceof GoogleDriveUserError ? failure("unavailable", error.message, "drive_unavailable") : internalFailure(error);
}

const orgOf = (actor: Actor) => actor.workspace === PERSONAL_WORKSPACE ? null : actor.workspace;
const ownerOf = (actor: Actor): ConnectorOwner => ({ userId: actor.userId, orgId: orgOf(actor) });

async function connection(db: Db, actor: Actor): Promise<ReportFilings["connection"]> {
    const status = await getGoogleDriveStatus(ownerOf(actor), db);
    const account = status.accountEmail ?? null;
    if (!status.available || !status.configured || !status.schemaReady) return { state: "unconfigured", account: null };
    if (!status.connected) return { state: "disconnected", account: null };
    const canCreate = status.tools.some(tool => tool.name === "google_drive_create_file" && tool.enabled);
    return { state: status.enabled && status.writeEnabled && !status.readOnly && canCreate ? "ready" : "restricted", account };
}

async function call(db: Db, actor: Actor, data: Record<string, unknown>) {
    return db.rpc("report_filings", { p_actor: actor.userId, p_org: orgOf(actor), p_data: data });
}

async function list(db: Db, actor: Actor, data: unknown): Promise<ServiceResult<ReportFilings>> {
    try {
        return ok({ ...(data as Omit<ReportFilings, "connection">), connection: await connection(db, actor) });
    } catch (error) {
        return internalFailure(error);
    }
}

export async function reportFilings(db: Db, actor: Actor, input?: { body: unknown }): Promise<ServiceResult<ReportFilings>> {
    if (!input) {
        const { data, error } = await call(db, actor, { action: "list" });
        return error ? rpcFailure(error) : list(db, actor, data);
    }
    const parsed = command.safeParse(input.body);
    if (!parsed.success) return failure("validation", "Choose a report and a folder with a name of up to 100 characters.");
    const change = parsed.data;
    if (change.action === "approve" || change.action === "check") {
        if (!dbJobsEnabled()) return failure("unavailable", "Filing is paused on this server.");
    }
    const prepared = change.action === "prepare" ? await prepare(db, actor, change) : ok(change);
    if (!prepared.ok) return prepared;
    const { data, error } = await call(db, actor, prepared.data);
    if (error) return rpcFailure(error);
    const org = orgOf(actor);
    // The tables hold the change itself. This copy puts it in the firm's activity history.
    if (change.action === "policy" ? data.policy.revision > change.revision : change.action === "approve")
        await recordAudit(db, { userId: actor.userId, userEmail: actor.userEmail, orgId: org,
            ...(change.action === "policy"
                ? { action: "org.app.changed", detail: { ...(org && { org_id: org }), app: "google-drive-filing@1", enabled: change.enabled } }
                : { action: "report.filing.approved", detail: "filing_id" in change ? { filing_id: change.filing_id } : {} }) });
    return list(db, actor, data);
}

export async function filingFolders(db: Db, actor: Actor): Promise<ServiceResult<FilingFolders>> {
    const { data, error } = await call(db, actor, { action: "list" });
    if (error) return rpcFailure(error);
    // Turned off means nothing is asked of Google, not even a list.
    if (!data.policy.enabled) return appOff();
    try {
        const access = await driveFilingAccess(ownerOf(actor), db);
        if (!access) return notConnected();
        const account = await driveAccount(access.token);
        return ok({ account, ...await listFilingFolders(access.token, account) });
    } catch (cause) {
        return driveFailure(cause);
    }
}

type Prepare = Extract<z.infer<typeof command>, { action: "prepare" }>;

/** Renders the file and reads the destination, so the reviewer approves the exact bytes, place and audience. */
async function prepare(db: Db, actor: Actor, change: Prepare): Promise<ServiceResult<Record<string, unknown>>> {
    const target = await call(db, actor, { action: "target", version_id: change.version_id, approval_id: change.approval_id });
    if (target.error) return rpcFailure(target.error);
    const { project_id, product_id } = target.data as { project_id: string; product_id: string };
    const rendered = await renderApprovedWorkProduct(db, { projectId: project_id, userId: actor.userId, userEmail: actor.userEmail },
        product_id, change.version_id, change.approval_id);
    if (!rendered.ok) return rendered;
    const { bytes, filename, evidence, digest } = rendered.data;
    try {
        const access = await driveFilingAccess(ownerOf(actor), db);
        if (!access) return notConnected();
        const account = await driveAccount(access.token);
        const existing = "id" in change.folder ? await readFilingFolder(access.token, change.folder.id, account) : null;
        if ("id" in change.folder && (!existing || existing.unavailable))
            return failure("conflict", "NorthWrit can’t file to that folder. Choose another one.");
        const [file_id, folder_id] = await reserveDriveIds(access.token, existing ? 1 : 2);
        const folder = existing ? { id: existing.id, name: existing.name, people: existing.people, is_new: false }
            : { id: folder_id, name: "name" in change.folder ? change.folder.name : "", people: [], is_new: true };
        return ok({ action: "prepare", version_id: change.version_id, approval_id: change.approval_id, grant_id: access.grantId,
            destination: { account, folder, filename, file_id, evidence_sha256: evidence },
            content: bytes.toString("base64"), file_sha256: digest, size: bytes.byteLength });
    } catch (error) {
        return driveFailure(error);
    }
}

const claimed = z.object({
    id, actor_id: id.nullable(), org_id: id.nullable(), grant_id: id, file_sha256: z.string(), check_only: z.boolean(),
    destination: z.object({ account: z.string(), filename: z.string(), file_id: z.string(),
        folder: z.object({ id: z.string(), name: z.string(), people: z.array(z.string()), is_new: z.boolean() }) }),
});

const sameFolder = (approved: { name: string; people: string[] }, now: FilingFolder | null) => !!now && !now.unavailable
    && now.name === approved.name && JSON.stringify(now.people) === JSON.stringify(approved.people);

/**
 * Sends one approved copy. An error thrown before "intent" retries safely,
 * because nothing has left. After it, only Drive's own answer decides: a claim
 * that finds the filing already sending looks for the copy and never resends.
 */
export const handleReportFiling: DbJobHandler = async (db, job) => {
    if (!job.claimed_at) throw new Error("Filing job has no claim");
    const claim = { p_job: job.id, p_attempt: job.attempts, p_claimed_at: job.claimed_at };
    async function step(phase: "inspect" | "intent" | "record" | "pause" | "refuse", data: Record<string, unknown> = {}) {
        const { data: result, error } = await db.rpc("report_filing_step", { ...claim, p_phase: phase, p_data: data });
        if (error) throw new Error("Filing state could not be saved", { cause: error });
        return result;
    }

    const initial = await step("inspect");
    if (initial === null) return;
    const { actor_id, org_id, grant_id, file_sha256, check_only, destination } = claimed.parse(initial);
    const { folder } = destination;
    const lost = () => step(check_only ? "pause" : "refuse", { reason: "connection_changed" });
    if (!actor_id) return void await lost();

    // A check may use a renewed connection to the same account. A send needs the one that was approved.
    const access = await driveFilingAccess({ userId: actor_id, orgId: org_id }, db, check_only ? undefined : grant_id);
    if (!access || await driveAccount(access.token) !== destination.account) return void await lost();
    const { token } = access;

    async function settle(missing: "missing" | "unknown") {
        let found;
        try {
            found = await findFiledCopy(token, destination.file_id);
        } catch {
            return step("pause", { reason: "unknown" });
        }
        if (!found) return step("pause", { reason: missing });
        // Drive can list a file before its checksum is ready.
        if (!found.sha256) return step("pause", { reason: "unknown" });
        if (found.sha256 !== file_sha256) return step("pause", { reason: "mismatch" });
        return step("record", { file_id: destination.file_id, sha256: found.sha256, url: found.url });
    }
    if (check_only) return void await settle("missing");

    if (!folder.is_new && !sameFolder(folder, await readFilingFolder(token, folder.id, destination.account)))
        return void await step("refuse", { reason: "folder_changed" });
    const intent = await step("intent");
    if (!intent) return;
    const bytes = Buffer.from(z.object({ content: z.string() }).parse(intent).content, "base64");
    if (createHash("sha256").update(bytes).digest("hex") !== file_sha256)
        return void await step("refuse", { reason: "rejected" });

    if (folder.is_new) {
        const made = await createFilingFolder(token, folder.id, folder.name);
        if (made === "rejected") return void await step("refuse", { reason: "rejected" });
        // Without a definite answer about the folder, the report itself was not sent.
        if (made === "unknown") return void await step("pause", { reason: "missing" });
        if (made === "exists") {
            const now = await readFilingFolder(token, folder.id, destination.account).catch(() => null);
            if (!sameFolder(folder, now)) return void await step("refuse", { reason: "folder_changed" });
        }
    }
    const sent = await uploadFiledCopy(token, { id: destination.file_id, name: destination.filename, folder: folder.id, bytes });
    if (sent === "rejected") return void await step("refuse", { reason: "rejected" });
    // Confirm from Drive's copy, whatever the upload answered.
    await settle("unknown");
};
