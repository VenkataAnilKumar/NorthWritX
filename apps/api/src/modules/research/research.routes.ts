import { Router, type Request, type Response } from "express";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { listResearchPassages, readResearchPassage } from "./research.service";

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
        createServerSupabase(), actor(req, res), req.params.versionId, req.params.sectionId,
    );
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

researchRouter.use(routerErrorHandler("[research]"));
