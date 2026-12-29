import { Router, type Request, type Response } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import { resolveWorkspaceFilter, sendWorkspaceFailure } from "../../lib/workspace";
import { sendServiceFailure } from "../../lib/serviceResult";
import { filingFolders, reportFilings } from "./reportFiling.service";

export const reportFilingRouter = Router();

async function respond(req: Request, res: Response, run: typeof reportFilings | typeof filingFolders) {
    res.setHeader("Cache-Control", "private, no-store");
    if (!req.query.workspace || Object.keys(req.query).length !== 1)
        return void res.status(400).json({ detail: "Select one workspace." });
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const scope = await resolveWorkspaceFilter(db, userId, req.query.workspace);
    if (!scope.ok) return void sendWorkspaceFailure(res, scope);
    if (!scope.workspace) return void res.status(400).json({ detail: "Select one workspace." });
    const actor = { userId, userEmail: res.locals.userEmail as string | undefined, workspace: scope.workspace };
    const result = await run(db, actor, req.method === "POST" ? { body: req.body } : undefined);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}
reportFilingRouter.route("/")
    .get(requireAuth, asyncRoute((req, res) => respond(req, res, reportFilings)))
    .post(requireAuth, asyncRoute((req, res) => respond(req, res, reportFilings)));
reportFilingRouter.get("/folders", requireAuth, asyncRoute((req, res) => respond(req, res, filingFolders)));
reportFilingRouter.use(routerErrorHandler("[report-filing]"));
