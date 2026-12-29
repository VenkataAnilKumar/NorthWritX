import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const drive = vi.hoisted(() => ({ access: vi.fn(), status: vi.fn() }));
const render = vi.hoisted(() => vi.fn());
const audit = vi.hoisted(() => vi.fn());
vi.mock("../../lib/integrations/googleDrive", () => ({ driveFilingAccess: drive.access, getGoogleDriveStatus: drive.status }));
vi.mock("../work-products/workProducts.service", () => ({ renderApprovedWorkProduct: render }));
vi.mock("../../lib/audit", () => ({ recordAudit: audit }));
vi.mock("../../lib/dbq/runner", () => ({ dbJobsEnabled: () => true }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createStandInDrive } = require("../../../scripts/stand-in-drive.cjs");
import { filingFolders, handleReportFiling, reportFilings } from "./reportFiling.service";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const account = "reviewer@example.test";
const bytes = Buffer.from("approved report");
const digest = createHash("sha256").update(bytes).digest("hex");
const actor = { userId: uuid(1), userEmail: account, workspace: uuid(2) };
const empty = { policy: { enabled: true, revision: 1 }, reports: [] };
let stand: any;
let steps: { phase: string; data: any }[];
let claimed: any;
let intent: unknown;
const rpc = vi.fn();
const db = { rpc } as any;
const job = { id: uuid(9), attempts: 1, claimed_at: "2026-12-29T00:00:00Z", payload: {} } as any;

beforeEach(() => {
    vi.clearAllMocks();
    stand = createStandInDrive(account);
    vi.stubGlobal("fetch", async (input: URL, init: RequestInit) => {
        const url = new URL(input);
        const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
        const [status, body] = stand.handle(init.method ?? "GET", url.pathname.replace("/drive/v3", "") + url.search, headers,
            Buffer.from((init.body as string | Uint8Array | undefined) ?? ""));
        if (!status) throw new TypeError("terminated");
        return new Response(JSON.stringify(body), { status });
    });
    drive.access.mockResolvedValue({ token: "token", grantId: uuid(3) });
    drive.status.mockResolvedValue({ available: true, configured: true, schemaReady: true, connected: true, enabled: true,
        writeEnabled: true, readOnly: false, accountEmail: account, tools: [{ name: "google_drive_create_file", enabled: true }] });
    render.mockResolvedValue({ ok: true, data: { bytes, filename: "Report - approved r2.docx", evidence: "e".repeat(64), digest } });
    steps = [];
    intent = { content: bytes.toString("base64") };
    claimed = { id: uuid(4), actor_id: uuid(1), org_id: uuid(2), grant_id: uuid(3), file_sha256: digest, check_only: false,
        destination: { account, filename: "Report - approved r2.docx", file_id: "reserved-file",
            folder: { id: "reserved-folder", name: "Filed reports", people: [], is_new: true } } };
    rpc.mockImplementation(async (name: string, args: any) => {
        if (name === "report_filings") return { data: args.p_data.action === "target" ? { project_id: uuid(5), product_id: uuid(6) } : empty };
        steps.push({ phase: args.p_phase, data: args.p_data });
        return { data: args.p_phase === "inspect" ? claimed : args.p_phase === "intent" ? intent : null };
    });
});
const last = () => steps.at(-1);

describe("sending an approved copy", () => {
    it("creates the folder and one file with the approved bytes, then records what Drive holds", async () => {
        await handleReportFiling(db, job);
        expect(steps.map(step => step.phase)).toEqual(["inspect", "intent", "record"]);
        expect(last()!.data).toEqual({ file_id: "reserved-file", sha256: digest, url: "https://drive.google.com/file/d/reserved-file/view" });
        expect(stand.reports()).toHaveLength(1);
        expect(stand.reports()[0]).toMatchObject({ name: "Report - approved r2.docx", parents: ["reserved-folder"], content: bytes });
        expect(drive.access).toHaveBeenCalledWith({ userId: uuid(1), orgId: uuid(2) }, db, uuid(3));
    });

    it("records the copy when Drive stored it but the answer was lost", async () => {
        stand.next = "lost_after";
        await handleReportFiling(db, job);
        expect(last()!.phase).toBe("record");
        expect(stand.reports()).toHaveLength(1);
    });

    it("pauses without a second upload when the outcome is unknown", async () => {
        stand.next = "lost_before";
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "pause", data: { reason: "unknown" } });
        expect(stand.requests.filter((row: string) => row.startsWith("POST /upload"))).toHaveLength(1);
    });

    it("only looks for the copy after a crash or a check, and never sends", async () => {
        claimed.check_only = true;
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "pause", data: { reason: "missing" } });
        expect(stand.requests.some((row: string) => row.startsWith("POST"))).toBe(false);
        // A renewed connection may be used to look, if it is the same account.
        expect(drive.access).toHaveBeenLastCalledWith(expect.anything(), db, undefined);
        stand.files.set("reserved-file", { id: "reserved-file", mimeType: "x", sha256Checksum: "0".repeat(64) });
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "pause", data: { reason: "mismatch" } });
        stand.next = "unreadable";
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "pause", data: { reason: "unknown" } });
    });

    it("cannot make a second file when the first copy arrives late", async () => {
        await handleReportFiling(db, job);
        steps = [];
        await handleReportFiling(db, job);
        expect(last()!.phase).toBe("record");
        expect(stand.reports()).toHaveLength(1);
    });

    it("reports a refusal from Drive as nothing filed", async () => {
        stand.next = "refused";
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "refuse", data: { reason: "rejected" } });
    });

    it.each([
        ["is shared with someone new", { shared: true, permissions: [{ type: "user", role: "reader", emailAddress: "other@example.test" }] }],
        ["was renamed", { name: "Something else" }],
        ["was moved to the bin", { trashed: true }],
    ])("sends nothing when the approved folder %s", async (_name, change) => {
        const folder = stand.addFolder("Filed reports");
        claimed.destination.folder = { id: folder, name: "Filed reports", people: [], is_new: false };
        Object.assign(stand.files.get(folder), change);
        await handleReportFiling(db, job);
        expect(steps.map(step => step.phase)).toEqual(["inspect", "refuse"]);
        expect(last()!.data).toEqual({ reason: "folder_changed" });
        expect(stand.reports()).toEqual([]);
    });

    it("sends nothing without the approved connection, with another account, or when the server withholds the file", async () => {
        drive.access.mockResolvedValueOnce(null);
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "refuse", data: { reason: "connection_changed" } });
        stand.account = "someone.else@example.test";
        await handleReportFiling(db, job);
        expect(last()).toEqual({ phase: "refuse", data: { reason: "connection_changed" } });
        stand.account = account;
        intent = null;
        await handleReportFiling(db, job);
        expect(last()!.phase).toBe("intent");
        expect(stand.files.size).toBe(0);
    });

    it("leaves a temporary failure before sending to the queue", async () => {
        drive.access.mockRejectedValueOnce(new Error("token service down"));
        await expect(handleReportFiling(db, job)).rejects.toThrow();
        expect(steps.map(step => step.phase)).toEqual(["inspect"]);
    });
});

describe("preparing and deciding", () => {
    const prepare = (folder: object) => reportFilings(db, actor, { body: { action: "prepare", version_id: uuid(7), approval_id: uuid(8), folder } });
    const stored = () => rpc.mock.calls.map(call => call[1].p_data).find(data => data?.action === "prepare");

    it("binds the exact file, account, folder and audience, and sends nothing", async () => {
        const folder = stand.addFolder("Client reports", { shared: true, permissions: [
            { type: "user", role: "owner", emailAddress: account }, { type: "group", role: "writer", emailAddress: "team@example.test" },
            { type: "domain", role: "reader", domain: "example.test" }, { type: "user", role: "reader", emailAddress: "left@example.test", deleted: true }] });
        expect((await prepare({ id: folder })).ok).toBe(true);
        expect(stored()).toMatchObject({ grant_id: uuid(3), file_sha256: digest, size: bytes.length, content: bytes.toString("base64"),
            destination: { account, filename: "Report - approved r2.docx", folder: { id: folder, name: "Client reports", is_new: false,
                people: ["Everyone at example.test (can view)", "team@example.test (can edit)"] } } });
        expect(stand.requests.every((row: string) => row.startsWith("GET"))).toBe(true);
    });

    it("reserves a new folder without creating it", async () => {
        expect((await prepare({ name: " Filed reports " })).ok).toBe(true);
        expect(stored().destination.folder).toMatchObject({ name: "Filed reports", is_new: true, people: [] });
        expect(stand.files.size).toBe(0);
    });

    it.each([
        ["a link", { shared: true, permissions: [{ type: "anyone", role: "reader" }] }, "link"],
        ["people Google won’t name", { shared: true, permissions: undefined }, "unknown"],
        ["a shared drive", { driveId: "drive" }, "shared_drive"],
        ["no write access", { capabilities: { canAddChildren: false } }, "read_only"],
    ])("refuses a folder with %s", async (_name, extra, unavailable) => {
        const folder = stand.addFolder("Folder", extra);
        expect(await filingFolders(db, actor)).toMatchObject({ ok: true, data: { account, folders: [{ id: folder, unavailable }] } });
        expect(await prepare({ id: folder })).toMatchObject({ ok: false, kind: "conflict" });
        expect(stored()).toBeUndefined();
    });

    it("asks Google for nothing while the app is off", async () => {
        rpc.mockResolvedValue({ data: { ...empty, policy: { enabled: false, revision: 0 } } });
        expect(await filingFolders(db, actor)).toMatchObject({ ok: false, code: "app_off" });
        rpc.mockResolvedValue({ error: { code: "NW403" } });
        expect(await prepare({ name: "Filed reports" })).toMatchObject({ ok: false, code: "app_off" });
        expect(render).not.toHaveBeenCalled();
        expect(stand.requests).toEqual([]);
    });

    it("explains an unusable connection and rejects malformed requests", async () => {
        drive.access.mockResolvedValue(null);
        expect(await prepare({ name: "Filed reports" })).toMatchObject({ ok: false, code: "drive_not_ready" });
        for (const body of [{}, { action: "prepare", version_id: uuid(7), approval_id: uuid(8), folder: { name: "a", id: "b" } },
            { action: "approve", filing_id: uuid(4), checkpoint: "no" }, { action: "approve", filing_id: uuid(4), checkpoint: digest, actor: uuid(5) }])
            expect(await reportFilings(db, actor, { body })).toMatchObject({ ok: false, kind: "validation" });
    });

    it("states the connection without its tokens and records decisions in the firm's history", async () => {
        const result = await reportFilings(db, actor);
        expect(result).toMatchObject({ ok: true, data: { connection: { state: "ready", account } } });
        expect(Object.keys((result as any).data.connection)).toEqual(["state", "account"]);
        expect(audit).not.toHaveBeenCalled();
        await reportFilings(db, actor, { body: { action: "approve", filing_id: uuid(4), checkpoint: digest } });
        expect(audit).toHaveBeenLastCalledWith(db, expect.objectContaining({ action: "report.filing.approved", orgId: uuid(2) }));
        await reportFilings(db, actor, { body: { action: "policy", enabled: false, revision: 0 } });
        expect(audit).toHaveBeenLastCalledWith(db, expect.objectContaining({ action: "org.app.changed" }));
        rpc.mockResolvedValue({ error: { code: "P0001", message: "already_filing" } });
        expect(await reportFilings(db, actor, { body: { action: "renew", filing_id: uuid(4), checkpoint: digest } }))
            .toMatchObject({ ok: false, kind: "conflict", detail: "This revision is already filed or being filed." });
    });
});
