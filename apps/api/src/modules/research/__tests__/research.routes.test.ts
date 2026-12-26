import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { researchRouter } from "../research.routes";
import { ontarioPassages } from "../research.ontario";

const access = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/access", () => ({ checkProjectAccess: access }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => ({ from, rpc }) }));
vi.mock("../../../middleware/auth", () => ({
    requireAuth(req: Request, res: Response, next: NextFunction) {
        if (req.headers.authorization !== "Bearer fixture-user") {
            res.status(401).end();
            return;
        }
        res.locals.userId = "fixture-reader";
        next();
    },
}));

const app = express();
app.use(express.json());
app.use("/projects/:projectId/research", researchRouter);
const matter = "88fffdbf-537c-438e-a299-48b2ade04b43";
const path = `/projects/${matter}/research/sources`;
const scope = { jurisdiction: "CA-ON", source_id: "synthetic-electronic-agreement" };
const lookup = (as_of: string, jurisdiction = scope.jurisdiction, source_id = scope.source_id) =>
    request(app).get(path).set("Authorization", "Bearer fixture-user").query({ jurisdiction, source_id, as_of });

beforeEach(() => {
    access.mockReset().mockResolvedValue({ ok: true });
    from.mockReset();
    rpc.mockReset();
    vi.stubEnv("NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", matter);
    vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", "");
    vi.stubEnv("NODE_ENV", "test");
});

describe("Ontario CiteCheck assessment history", () => {
    it("withholds an archived passage whose current digest no longer matches", async () => {
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", matter);
        const memoId = "1122976d-d28d-4ed2-8a16-b869bd23e59d";
        const [primary, supporting] = ontarioPassages;
        const memo = { id: memoId, finding: "Saved finding.", passage: {
            ...primary, content_sha256: "0".repeat(64), supporting_passages: [supporting],
        } };
        from.mockReturnValue({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: memo }) });
        const response = await request(app).get(`/projects/${matter}/research/memos/${memoId}`)
            .set("Authorization", "Bearer fixture-user").expect(200);
        expect(response.body.unavailable_sections).toEqual([primary.section_id]);
        expect(response.body.passage.text).toBe("");
        expect(response.body.passage.supporting_passages).toEqual([supporting]);
    });

    it("recovers the enclosing sentence for a legacy assessment and preserves a stored context", async () => {
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", matter);
        const memoId = "1122976d-d28d-4ed2-8a16-b869bd23e59d";
        const passage = ontarioPassages[0];
        const context = "Section 19 applies unless the parties agree otherwise.";
        const claim = "Section 19 applies";
        const row = { id: "d28cdf9a-fe3e-47a4-aa45-a16cef86118a", reviewer_id: "reviewer",
            created_at: "2026-12-12T12:00:00Z", claim, rationale: "Read the qualification.",
            state: "verified", claim_context: null, evidence: [] };
        from.mockImplementation(table => ({
            select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: { id: memoId, finding: context, passage } }),
            limit: vi.fn().mockResolvedValue({ data: table === "research_assessments" ? [
                row, { ...row, claim_context: "Previously recorded context." },
            ] : [] }),
        }));
        const response = await request(app).get(`/projects/${matter}/research/memos/${memoId}/assessments`)
            .set("Authorization", "Bearer fixture-user").expect(200);
        expect(response.body.items.map((item: { claim_context: string }) => item.claim_context))
            .toEqual([context, "Previously recorded context."]);
    });

    it("preserves the historical state while withholding claim, rationale and references when a digest no longer matches", async () => {
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", matter);
        const memoId = "1122976d-d28d-4ed2-8a16-b869bd23e59d";
        const passage = ontarioPassages[0];
        const metadata = { id: "d28cdf9a-fe3e-47a4-aa45-a16cef86118a", reviewer_id: "reviewer",
            created_at: "2026-12-12T12:00:00Z" };
        from.mockImplementation(table => {
            const query = {
                select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
                maybeSingle: vi.fn().mockResolvedValue({ data: { id: memoId, passage } }),
                limit: vi.fn().mockResolvedValue({ data: [{ ...metadata, claim: "Superseded claim",
                    rationale: "Historical rationale", state: "verified", evidence: [{
                        source_id: passage.source_id, version_id: passage.version_id, section_id: passage.section_id,
                        content_sha256: "0".repeat(64),
                    }] }] }),
            };
            expect(["research_memos", "research_assessments"]).toContain(table);
            return query;
        });
        const response = await request(app).get(`/projects/${matter}/research/memos/${memoId}/assessments`)
            .set("Authorization", "Bearer fixture-user").expect(200);
        expect(response.body).toEqual({ items: [{ ...metadata, state: "unavailable", historical_state: "verified" }], next_cursor: null });
    });
});

describe("Ontario statute collection", () => {
    it("bounds the supplied consolidation and exposes only the configured collection", async () => {
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", matter);
        const start = await lookup("2020-05-15", "CA-ON", "on-eca-2000").expect(200);
        const end = await lookup("2026-11-27", "CA-ON", "on-eca-2000").expect(200);
        expect(start.body).toEqual(end.body);
        expect(end.body.passages.map((passage: { section_id: string }) => passage.section_id))
            .toEqual(["19", "3-1", "26", "28", "31"]);
        expect(end.body.passages[0]).toMatchObject({
            source_type: "ontario_statute",
            provenance: {
                currency_date: "2026-11-27",
                copyright_notice: "© King's Printer for Ontario, 2000.",
                version_notice: "This reproduction is not an official version.",
            },
        });
        for (const date of ["2020-05-14", "2026-11-28"]) {
            expect((await lookup(date, "CA-ON", "on-eca-2000").expect(200)).body.status)
                .toBe("unavailable_version");
        }
        expect((await lookup("2025-01-01").expect(200)).body.status).toBe("out_of_scope");
    });

    it("denies Ontario source lookup and exact citations in production", async () => {
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", matter);
        vi.stubEnv("NODE_ENV", "production");
        await lookup("2026-11-27", "CA-ON", "on-eca-2000").expect(404);
        await request(app).get(`${path}/on-eca-2000-2020-05-15-through-2026-11-27/19`)
            .set("Authorization", "Bearer fixture-user").expect(404);
        expect(access).not.toHaveBeenCalled();
    });
});

afterEach(() => vi.unstubAllEnvs());

describe("synthetic Matter research sources", () => {
    it("selects a date-scoped version and reopens an older exact passage by citation identity", async () => {
        const old = await lookup("2024-12-31").expect(200);
        const current = await lookup("2025-01-01").expect(200);
        const [oldPassage] = old.body.passages;
        const [newPassage] = current.body.passages;

        expect(old.body.status).toBe("available");
        expect(oldPassage.source_type).toBe("synthetic_statute");
        expect(newPassage.version_id).not.toBe(oldPassage.version_id);
        expect(newPassage.content_sha256).not.toBe(oldPassage.content_sha256);

        const response = await request(app).get(`${path}/${oldPassage.version_id}/${oldPassage.section_id}`)
            .set("Authorization", "Bearer fixture-user").expect("Cache-Control", "private, no-store").expect(200);
        expect(response.body).toEqual(oldPassage);
        await request(app).get(`${path}/${oldPassage.version_id}/${oldPassage.section_id}`)
            .set("Authorization", "Bearer fixture-user").query({ digest: "0".repeat(64) }).expect(404);
        expect(access).toHaveBeenCalledWith(matter, "fixture-reader", undefined, expect.anything());
    });

    it("distinguishes scope mismatch, unavailable coverage, and invalid dates", async () => {
        expect((await lookup("2025-01-01", "CA-FED").expect(200)).body)
            .toEqual({ status: "out_of_scope", passages: [] });
        expect((await lookup("2026-01-01").expect(200)).body)
            .toEqual({ status: "unavailable_version", passages: [] });
        await lookup("2025-02-29").expect(400);
    });

    it("requires authentication and current access to the configured Matter", async () => {
        await request(app).get(path).expect(401);
        access.mockResolvedValue({ ok: false });
        await lookup("2025-01-01").expect(404);
        await request(app).get(`${path}/synthetic-electronic-agreement-2024/formation`)
            .set("Authorization", "Bearer fixture-user").expect(404);
    });

    it("keeps the fixture disabled outside its configured Matter and in production", async () => {
        vi.stubEnv("NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", "");
        await lookup("2025-01-01").expect(404);
        vi.stubEnv("NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", matter);
        vi.stubEnv("NODE_ENV", "production");
        await lookup("2025-01-01").expect(404);
        expect(access).not.toHaveBeenCalled();
    });
});

describe("private source checks", () => {
    const runs = `/projects/${matter}/research/runs`;
    const runId = "ca4a6f06-b55c-4576-8467-be83f0417d20";
    const send = (url: string, data: object) => request(app).post(url).set("Authorization", "Bearer fixture-user").send(data);
    const decisions = `${runs}/${runId}/decisions`;
    const approve = { action: "approve", revision: 1, checkpoint: "a".repeat(64) };

    it("keeps pilot drafts inaccessible outside the enabled matter and in production", async () => {
        await request(app).get(runs).expect(401);
        access.mockResolvedValue({ ok: false });
        await send(decisions, approve).expect(404);
        access.mockResolvedValue({ ok: true });
        vi.stubEnv("NODE_ENV", "production");
        await send(decisions, approve).expect(404);
        expect(rpc).not.toHaveBeenCalled();
    });

    it("rejects client changes to the actor, finding or tool on approval", async () => {
        for (const override of [{ actor: "someone" }, { finding: "new" }, { tool: "send" }, { revision: 0 }, { checkpoint: "" }])
            await send(decisions, { ...approve, ...override }).expect(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    it("uses the current session and a private response for a decision", async () => {
        rpc.mockResolvedValue({ data: { status: "completed" }, error: null });
        await send(decisions, approve).expect(200).expect("Cache-Control", "private, no-store");
        expect(rpc).toHaveBeenCalledWith("research_run", expect.objectContaining({
            p_actor: "fixture-reader", p_project: matter, p_action: "approve", p_id: runId, p_data: approve,
        }));
    });

    it("keeps cancellation available while new work is disabled", async () => {
        vi.stubEnv("DB_JOBS_ENABLED", "false");
        await send(decisions, { action: "retry", revision: 2 }).expect(503);
        rpc.mockResolvedValue({ data: { status: "cancelled" }, error: null });
        await send(decisions, { action: "cancel", revision: 2 }).expect(200);
        expect(rpc).toHaveBeenCalledTimes(1);
    });
});

describe("test filing boundary", () => {
    const url = `/projects/${matter}/research/runs/ca4a6f06-b55c-4576-8467-be83f0417d20/filing`;
    const submit = (data: object) => request(app).post(url).set("Authorization", "Bearer fixture-user").send(data);

    it("requires a deliberate synthetic test scope and is disabled in production", async () => {
        vi.stubEnv("NORTHWRIT_TEST_FILING_MATTER_ID", "");
        await submit({ action: "prepare" }).expect(404);
        vi.stubEnv("NORTHWRIT_TEST_FILING_MATTER_ID", matter);
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", matter);
        await submit({ action: "prepare" }).expect(404);
        vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", "");
        vi.stubEnv("NODE_ENV", "production");
        await submit({ action: "prepare" }).expect(404);
        expect(rpc).not.toHaveBeenCalled();
    });

    it("rejects payload, actor and destination overrides before the decision transaction", async () => {
        vi.stubEnv("NORTHWRIT_TEST_FILING_MATTER_ID", matter);
        for (const extra of [{ actor: matter }, { destination: "other" }, { recipient: "other" }, { payload: "new" }])
            await submit({ action: "approve", checkpoint: "a".repeat(64), ...extra }).expect(400);
        await submit({ action: "approve" }).expect(400);
        await submit({ action: "reconcile" }).expect(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    it("permits a stop while the queue is paused and keeps the result private", async () => {
        vi.stubEnv("NORTHWRIT_TEST_FILING_MATTER_ID", matter);
        vi.stubEnv("DB_JOBS_ENABLED", "false");
        const checkpoint = "a".repeat(64);
        await submit({ action: "approve", checkpoint }).expect(503);
        rpc.mockResolvedValue({ data: { state: "cancelled" }, error: null });
        await submit({ action: "cancel", checkpoint }).expect(200).expect("Cache-Control", "private, no-store");
        expect(rpc).toHaveBeenCalledWith("research_filing", expect.objectContaining({
            p_actor: "fixture-reader", p_action: "cancel", p_checkpoint: checkpoint,
        }));
    });
});
