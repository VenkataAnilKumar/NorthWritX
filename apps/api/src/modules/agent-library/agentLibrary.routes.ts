import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import { resolveWorkspaceFilter, sendWorkspaceFailure } from "../../lib/workspace";
import { sendServiceFailure } from "../../lib/serviceResult";
import { agentLibrary } from "./agentLibrary.service";

export const agentLibraryRouter = Router();
const handle = asyncRoute(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!req.query.workspace || Object.keys(req.query).length !== 1)
        return void res.status(400).json({ detail: "Select one workspace." });
    const actor = res.locals.userId as string;
    const db = createServerSupabase();
    const scope = await resolveWorkspaceFilter(db, actor, req.query.workspace);
    if (!scope.ok) return void sendWorkspaceFailure(res, scope);
    if (!scope.workspace) return void res.status(400).json({ detail: "Select one workspace." });
    const result = await agentLibrary(db, actor, scope.workspace, req.method === "POST" ? { input: req.body, email: res.locals.userEmail as string | undefined } : undefined);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
});
agentLibraryRouter.route("/").get(requireAuth, handle).post(requireAuth, handle);
agentLibraryRouter.use(routerErrorHandler("[agent-library]"));
