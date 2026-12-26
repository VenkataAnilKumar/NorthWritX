import { Router } from "express";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { workflowSuggestion } from "./assistantRouting.service";

export const assistantRoutingRouter = Router({ mergeParams: true });
assistantRoutingRouter.use(requireAuth, (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
});

function operation(action: "start" | "latest" | "read" | "cancel") {
    return asyncRoute(async (req, res) => {
        const result = await workflowSuggestion(createServerSupabase(), {
            projectId: String(req.params.projectId), userId: res.locals.userId as string,
        }, action, req.params.runId, req.body);
        if (!result.ok) return void sendServiceFailure(res, result);
        res.json(result.data);
    });
}

assistantRoutingRouter.get("/", operation("latest"));
assistantRoutingRouter.post("/", operation("start"));
assistantRoutingRouter.get("/:runId", operation("read"));
assistantRoutingRouter.post("/:runId/cancel", operation("cancel"));
