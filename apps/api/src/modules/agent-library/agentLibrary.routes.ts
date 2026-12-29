import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import { resolveWorkspaceFilter, sendWorkspaceFailure } from "../../lib/workspace";
import { sendServiceFailure } from "../../lib/serviceResult";
import { agentLibrary } from "./agentLibrary.service";
import { noticeSchedules } from "./agentSchedules.service";

export const agentLibraryRouter = Router();
const handle = (schedules: boolean) => asyncRoute(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!req.query.workspace || Object.keys(req.query).length !== 1)
        return void res.status(400).json({ detail: "Select one workspace." });
    const actor = res.locals.userId as string;
    const db = createServerSupabase();
    const scope = await resolveWorkspaceFilter(db, actor, req.query.workspace);
    if (!scope.ok) return void sendWorkspaceFailure(res, scope);
    if (!scope.workspace) return void res.status(400).json({ detail: "Select one workspace." });
    const change = req.method === "POST" ? { input: req.body, email: res.locals.userEmail as string | undefined } : undefined;
    const result = await (schedules ? noticeSchedules : agentLibrary)(db, actor, scope.workspace, change);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
});
agentLibraryRouter.route("/").get(requireAuth, handle(false)).post(requireAuth, handle(false));
agentLibraryRouter.route("/schedules").get(requireAuth, handle(true)).post(requireAuth, handle(true));
agentLibraryRouter.use(routerErrorHandler("[agent-library]"));
