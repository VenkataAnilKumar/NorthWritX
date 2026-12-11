import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { researchRouter } from "../research.routes";

const access = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/access", () => ({ checkProjectAccess: access }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => ({}) }));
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
app.use("/projects/:projectId/research", researchRouter);
const matter = "88fffdbf-537c-438e-a299-48b2ade04b43";
const path = `/projects/${matter}/research/sources`;
const scope = { jurisdiction: "CA-ON", source_id: "synthetic-electronic-agreement" };
const lookup = (as_of: string, jurisdiction = scope.jurisdiction) =>
    request(app).get(path).set("Authorization", "Bearer fixture-user").query({ ...scope, jurisdiction, as_of });

beforeEach(() => {
    access.mockReset().mockResolvedValue({ ok: true });
    vi.stubEnv("NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", matter);
    vi.stubEnv("NODE_ENV", "test");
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
