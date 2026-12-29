/**
 * TEST ONLY. A stand-in for the few Google Drive requests that report filing makes.
 * It is not Google Drive, and passing against it does not verify Google's service.
 *
 * Product code has no setting that redirects Google requests. The verification
 * script preloads this file into its own API and worker, which sends their Drive
 * requests to a server on this machine:
 *   NORTHWRIT_STAND_IN_DRIVE=http://127.0.0.1:PORT node --require stand-in-drive.cjs …
 */
const http = require("node:http");
const { createHash, randomBytes } = require("node:crypto");

const FOLDER = "application/vnd.google-apps.folder";
const target = /^https:\/\/www\.googleapis\.com(\/upload)?\/drive\/v3(\/.*)$/;

exports.createStandInDrive = function (account) {
    const files = new Map();
    const state = { account, next: "ok", requests: [], files,
        addFolder(name, extra = {}) {
            const id = "folder-" + randomBytes(8).toString("hex");
            files.set(id, { id, name, mimeType: FOLDER, shared: false, capabilities: { canAddChildren: true }, ...extra });
            return id;
        },
        reports: () => [...files.values()].filter(file => file.mimeType !== FOLDER) };

    /** Returns [status, body]. Status 0 drops the connection. Status -1 leaves it open. */
    state.handle = function (method, path, headers, body) {
        const url = new URL(path, "http://stand-in");
        const route = url.pathname.replace(/^\/upload/, "");
        state.requests.push(method + " " + url.pathname);
        if (!/^Bearer .+/.test(headers.authorization ?? "")) return [401, {}];
        if (route === "/about") return [200, { user: { emailAddress: state.account } }];
        if (route === "/files/generateIds") return [200, { ids: Array.from({ length: Number(url.searchParams.get("count")) }, () => "reserved-" + randomBytes(10).toString("hex")) }];
        if (route === "/files" && method === "GET") return [200, { files: [...files.values()].filter(file => file.mimeType === FOLDER && !file.trashed) }];
        if (method === "GET") {
            if (state.next === "unreadable") return [503, {}];
            const file = files.get(decodeURIComponent(route.slice("/files/".length)));
            return file ? [200, { ...file, content: undefined }] : [404, {}];
        }
        if (method !== "POST" || route !== "/files") return [405, {}];
        const upload = url.pathname.startsWith("/upload");
        const mode = upload ? state.next : "ok";
        if (upload) state.next = "ok";
        if (mode === "refused") return [403, {}];
        if (mode === "lost_before") return [0];
        let file, content;
        if (upload) {
            const boundary = Buffer.from("\r\n--" + /boundary=(\S+)/.exec(headers["content-type"])[1]);
            const split = Buffer.from("\r\n\r\n");
            const metadata = body.indexOf(split) + 4, second = body.indexOf(boundary, metadata);
            file = JSON.parse(body.subarray(metadata, second).toString());
            const start = body.indexOf(split, second) + 4;
            content = body.subarray(start, body.indexOf(boundary, start));
        } else file = JSON.parse(body.toString());
        if (files.has(file.id)) return [409, {}];
        if (file.parents?.some(parent => !files.has(parent))) return [404, {}];
        files.set(file.id, { shared: false, capabilities: { canAddChildren: true }, ...file,
            ...(content && { content, sha256Checksum: createHash("sha256").update(content).digest("hex"),
                webViewLink: "https://drive.google.com/file/d/" + file.id + "/view" }) });
        if (mode === "lost_after") return [0];
        if (mode === "hold_after") return [-1];
        return [200, { id: file.id }];
    };
    return state;
};

/** Serves the stand-in to other processes. */
exports.serveStandInDrive = async function (drive) {
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const [status, body] = drive.handle(req.method, req.url, req.headers, Buffer.concat(chunks));
        if (status === -1) return; // Never answers.
        if (!status) return void req.socket.destroy();
        res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return { url: "http://127.0.0.1:" + server.address().port, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
};

const redirect = process.env.NORTHWRIT_STAND_IN_DRIVE;
if (redirect && /^http:\/\/127\.0\.0\.1:\d+$/.test(redirect)) {
    const original = globalThis.fetch;
    globalThis.fetch = (input, init) => {
        const match = target.exec(String(input instanceof Request ? input.url : input));
        return original(match ? redirect + (match[1] ?? "") + match[2] : input, init);
    };
}
