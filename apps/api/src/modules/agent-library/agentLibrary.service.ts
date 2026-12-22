import { z } from "zod";
import type { AgentLibrary, AgentLibraryAction } from "@northwrit/contracts";
import type { Db } from "../../lib/supabase";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { PERSONAL_WORKSPACE } from "../../lib/workspace";
import { memoPilot } from "../research/research.service";

const resource = z.enum(["contract-notice@1", "research-ai@1"]);
const revision = z.number().int().min(1).max(2147483646);
const preset = { preset_id: z.string().uuid(), revision };
const command = z.discriminatedUnion("action", [
    z.object({ action: z.enum(["install", "remove"]), resource }).strict(),
    z.object({ action: z.literal("save"), revision: revision.or(z.literal(0)),
        name: z.string().trim().min(3).max(80).regex(/^[^\u0000-\u001f\uD800-\uDFFF]+$/u),
        minimum_days: z.number().int().min(0).max(999) }).strict(),
    z.object({ action: z.literal("restore"), ...preset }).strict(),
    z.object({ action: z.literal("copy"), ...preset, source_run: z.string().uuid() }).strict(),
]) satisfies z.ZodType<AgentLibraryAction>;

export async function agentLibrary(db: Db, actor: string, workspace: string, change?: { input: unknown }):
Promise<ServiceResult<AgentLibrary>> {
    const parsed = change && command.safeParse(change.input);
    if (parsed && !parsed.success) return failure("validation", "Check the starter, version and notice threshold.");
    const org = workspace === PERSONAL_WORKSPACE ? null : workspace;
    const pilot = process.env.NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID;
    const { data, error } = await db.rpc("agent_library", {
        p_actor: actor, p_org: org, p_data: parsed?.data ?? { action: "list" },
        p_memo: pilot && memoPilot(pilot, org, actor) ? pilot : null,
    });
    if (error?.code === "P0002" || error?.code === "42501")
        return failure("not_found", "This resource is unavailable in your workspace.");
    if (["P0001", "55P03", "23505"].includes(error?.code ?? ""))
        return failure("conflict", "The setup changed. Refresh and review the latest version.");
    if (error) return internalFailure(error);
    return ok(data as AgentLibrary);
}
