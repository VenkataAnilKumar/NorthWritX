import { Router, type Request, type Response } from "express";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import {
    liveMemo, approvedMemoFile, listResearchAssessments, listResearchMemos, listResearchPassages, readResearchMemo, readResearchPassage,
    researchFiling, decideResearchRun, listResearchRuns, readResearchRun, startResearchRun,
    saveResearchAssessment, saveResearchMemo,
} from "./research.service";

export const researchRouter = Router({ mergeParams: true });
researchRouter.use(requireAuth, (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
});

function actor(req: Request, res: Response) {
    return {
        projectId: String(req.params.projectId),
        userId: res.locals.userId as string,
        userEmail: res.locals.userEmail as string | undefined,
    };
}

researchRouter.get("/sources", asyncRoute(async (req, res) => {
    const result = await listResearchPassages(createServerSupabase(), actor(req, res), {
        jurisdiction: req.query.jurisdiction,
        sourceId: req.query.source_id,
        asOf: req.query.as_of,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.get("/sources/:versionId/:sectionId", asyncRoute(async (req, res) => {
    const result = await readResearchPassage(
        createServerSupabase(), actor(req, res), req.params.versionId, req.params.sectionId, req.query.digest,
    );
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

function memoHandler(action: "list" | "start" | "read" | "decide") {
    return asyncRoute(async (req, res) => {
        const result = await liveMemo(createServerSupabase(), actor(req, res), action, req.params.runId, req.body);
        if (!result.ok) return void sendServiceFailure(res, result);
        res.json(result.data);
    });
}

researchRouter.get("/drafts", memoHandler("list"));
researchRouter.post("/drafts", memoHandler("start"));
researchRouter.get("/drafts/:runId", memoHandler("read"));
researchRouter.post("/drafts/:runId", memoHandler("decide"));
researchRouter.get("/drafts/:runId/file/:checkpoint", asyncRoute(async (req, res) => {
    const result = await approvedMemoFile(createServerSupabase(), actor(req, res), req.params.runId, req.params.checkpoint);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.attachment("NorthWrit-Ontario-research-memo.docx").send(result.data);
}));

researchRouter.get("/runs", asyncRoute(async (req, res) => {
    const result = await listResearchRuns(createServerSupabase(), actor(req, res));
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.get("/runs/:runId", asyncRoute(async (req, res) => {
    const result = await readResearchRun(createServerSupabase(), actor(req, res), req.params.runId);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.post("/runs", asyncRoute(async (req, res) => {
    const result = await startResearchRun(createServerSupabase(), actor(req, res), req.body);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.post("/runs/:runId/decisions", asyncRoute(async (req, res) => {
    const result = await decideResearchRun(createServerSupabase(), actor(req, res), req.params.runId, req.body);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.get("/runs/:runId/filing", asyncRoute(async (req, res) => {
    const result = await researchFiling(createServerSupabase(), actor(req, res), req.params.runId);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.post("/runs/:runId/filing", asyncRoute(async (req, res) => {
    const result = await researchFiling(createServerSupabase(), actor(req, res), req.params.runId, req.body ?? null);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.get("/memos", asyncRoute(async (req, res) => {
    const result = await listResearchMemos(createServerSupabase(), actor(req, res), req.query.before);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.post("/memos", asyncRoute(async (req, res) => {
    const result = await saveResearchMemo(createServerSupabase(), actor(req, res), req.body);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.get("/memos/:memoId", asyncRoute(async (req, res) => {
    const result = await readResearchMemo(createServerSupabase(), actor(req, res), req.params.memoId);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.get("/memos/:memoId/assessments", asyncRoute(async (req, res) => {
    const result = await listResearchAssessments(createServerSupabase(), actor(req, res), req.params.memoId, req.query.before);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.post("/memos/:memoId/assessments", asyncRoute(async (req, res) => {
    const result = await saveResearchAssessment(createServerSupabase(), actor(req, res), req.params.memoId, req.body);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.use(routerErrorHandler("[research]"));
