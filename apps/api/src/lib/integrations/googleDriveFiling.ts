import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FilingFolder } from "@northwrit/contracts";
import { googleDriveHttpError, googleDriveRequest } from "./googleDriveHttp";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * What is known after a request that could change Drive. Only an answer that
 * refuses the request proves nothing was stored. A timeout, a server error or
 * an unreadable answer proves nothing at all.
 */
export type DriveOutcome = "stored" | "exists" | "rejected" | "unknown";
export type FiledCopy = { sha256: string | null; url: string | null };

const permission = z.object({
    type: z.enum(["user", "group", "domain", "anyone"]), role: z.string(),
    emailAddress: z.string().optional(), domain: z.string().optional(), deleted: z.boolean().optional(),
});
const folder = z.object({
    id: z.string().min(1), name: z.string(), mimeType: z.string(), trashed: z.boolean().optional(),
    shared: z.boolean().optional(), driveId: z.string().optional(),
    capabilities: z.object({ canAddChildren: z.boolean().optional() }).optional(),
    permissions: z.array(permission).optional(),
});
const folderFields = "id,name,mimeType,trashed,shared,driveId,capabilities(canAddChildren),permissions(type,role,emailAddress,domain,deleted)";

function request(token: string, base: string, path: string, params: Record<string, string>, init: RequestInit = {}) {
    const url = new URL(base + path);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return googleDriveRequest(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
}

async function read(token: string, path: string, params: Record<string, string>): Promise<unknown> {
    const response = await request(token, API, path, params);
    if (!response.ok) throw googleDriveHttpError(response.status);
    return response.json();
}

const access: Record<string, string> = { reader: "can view", commenter: "can comment", owner: "owner" };

/** Everyone except the filer who can open files in this folder, or why it can't be used. */
function describeFolder(value: z.infer<typeof folder>, account: string): FilingFolder {
    const base = { id: value.id, name: value.name, people: [] as string[] };
    if (value.driveId) return { ...base, unavailable: "shared_drive" };
    if (value.capabilities?.canAddChildren !== true) return { ...base, unavailable: "read_only" };
    // Google lists the people only to someone who can manage sharing.
    if (value.shared !== false && !value.permissions) return { ...base, unavailable: "unknown" };
    const others = (value.permissions ?? []).filter(row => !row.deleted
        && !(row.type === "user" && row.emailAddress?.toLowerCase() === account.toLowerCase()));
    if (others.some(row => row.type === "anyone")) return { ...base, unavailable: "link" };
    const people = others.map(row => {
        const who = row.type === "domain" ? row.domain && `Everyone at ${row.domain}` : row.emailAddress;
        return who && `${who} (${access[row.role] ?? "can edit"})`;
    });
    if (people.some(person => !person)) return { ...base, unavailable: "unknown" };
    return { ...base, people: (people as string[]).sort() };
}

export async function driveAccount(token: string): Promise<string> {
    const data = await read(token, "/about", { fields: "user(emailAddress)" });
    return z.object({ user: z.object({ emailAddress: z.string().min(3) }) }).parse(data).user.emailAddress;
}

/** Folders this connection can reach. With the limited scope, those are the ones NorthWrit made or the person picked. */
export async function listFilingFolders(token: string, account: string): Promise<{ folders: FilingFolder[]; more: boolean }> {
    const data = await read(token, "/files", {
        q: `mimeType='${FOLDER}' and trashed=false`, pageSize: "50", orderBy: "modifiedTime desc",
        fields: `nextPageToken,files(${folderFields})`,
    });
    const page = z.object({ files: z.array(folder), nextPageToken: z.string().optional() }).parse(data);
    return { folders: page.files.map(row => describeFolder(row, account)), more: !!page.nextPageToken };
}

export async function readFilingFolder(token: string, id: string, account: string): Promise<FilingFolder | null> {
    const response = await request(token, API, `/files/${encodeURIComponent(id)}`, { fields: folderFields });
    if (response.status === 404) return null;
    if (!response.ok) throw googleDriveHttpError(response.status);
    const value = folder.parse(await response.json());
    return value.mimeType !== FOLDER || value.trashed ? null : describeFolder(value, account);
}

/** IDs reserved before sending. Drive refuses a second file with the same ID, so a repeat can't make another copy. */
export async function reserveDriveIds(token: string, count: number): Promise<string[]> {
    const data = await read(token, "/files/generateIds", { count: String(count), space: "drive", type: "files" });
    return z.object({ ids: z.array(z.string().regex(/^[\w-]{10,200}$/)).length(count) }).parse(data).ids;
}

const copy = z.object({ id: z.string(), sha256Checksum: z.string().optional(), webViewLink: z.string().optional() });

/** Null means Drive says there is no such file. Throws when Drive gives no usable answer. */
export async function findFiledCopy(token: string, id: string): Promise<FiledCopy | null> {
    const response = await request(token, API, `/files/${encodeURIComponent(id)}`, { fields: "id,sha256Checksum,webViewLink" });
    if (response.status === 404) return null;
    if (!response.ok) throw googleDriveHttpError(response.status);
    const file = copy.parse(await response.json());
    const link = file.webViewLink;
    return { sha256: file.sha256Checksum ?? null, url: link && /^https:\/\/(drive|docs)\.google\.com\//.test(link) ? link : null };
}

async function create(token: string, base: string, params: Record<string, string>, init: RequestInit): Promise<DriveOutcome> {
    try {
        const { ok, status } = await request(token, base, "/files", { fields: "id", ...params }, { method: "POST", ...init });
        if (ok) return "stored";
        if (status === 409) return "exists";
        return status >= 400 && status < 500 && status !== 408 ? "rejected" : "unknown";
    } catch {
        return "unknown";
    }
}

export function createFilingFolder(token: string, id: string, name: string) {
    return create(token, API, {}, { headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name, mimeType: FOLDER }) });
}

export function uploadFiledCopy(token: string, file: { id: string; name: string; folder: string; bytes: Buffer }) {
    const boundary = `northwrit_${randomUUID()}`;
    const metadata = JSON.stringify({ id: file.id, name: file.name, parents: [file.folder], mimeType: DOCX_TYPE });
    return create(token, UPLOAD_API, { uploadType: "multipart" }, {
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: new Uint8Array(Buffer.concat([
            Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${DOCX_TYPE}\r\n\r\n`),
            file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`)])),
    });
}
