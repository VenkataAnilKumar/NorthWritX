import { z } from "zod";
import type { AgentLibrary, AgentLibraryAction } from "@northwrit/contracts";
import type { Db } from "../../lib/supabase";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { PERSONAL_WORKSPACE } from "../../lib/workspace";
import { recordAudit } from "../../lib/audit";
import { memoPilot } from "../research/research.service";

const resource = z.enum(["contract-notice@1", "research-ai@1"]);
const revision = z.number().int().min(1).max(2147483646);
const preset = { preset_id: z.string().uuid(), revision };
const base = { revision: revision.or(z.literal(0)) };
const days = z.number().int().min(1).max(999);
const input = z.object({
    name: z.string().trim().min(3).max(80).regex(/^[^\u0000-\u001f\uD800-\uDFFF]+$/u),
    minimum_days: z.number().int().min(0).max(999),
    workflow: z.object({
        instructions: z.string().trim().max(500).regex(/^[^\u0000-\u0009\u000b-\u001f\uD800-\uDFFF]*$/u),
        team: z.object({
            drafting: z.enum(["work-product-drafting@1", "findings-drafting@1"]),
            critic: z.enum(["terms-critic@1", "completeness-critic@1"]),
            max_passes: z.number().int().min(1).max(5),
            comparison: z.literal("notice-change@1").optional(),
        }).strict(),
    }).strict(),
    sample: z.object({ original: days, amended: days, ceiling: days, missing_schedule: z.boolean() }).strict(),
}).strict();
/** SQLSTATE raised by require_agents. */
export const AGENT_WITHDRAWN = "NW403";
export const agentWithdrawn = () => failure("forbidden",
    "An administrator has withdrawn an agent, specialist or tool that this uses.", "agent_withdrawn");
/** SQLSTATE raised when a suspended or retired version would start or continue work. */
export const VERSION_UNAVAILABLE = "NW423";
export const versionUnavailable = () => failure("conflict",
    "This version is suspended, retired or withdrawn. Choose another version in Agent Builder.", "version_unavailable");
const reason = z.string().trim().min(3).max(200).regex(/^[^\u0000-\u001f\uD800-\uDFFF]+$/u);
const component = z.enum(["notice-report@1", "work-product-drafting@1", "findings-drafting@1", "terms-critic@1", "completeness-critic@1", "notice-change@1"]);
const release_id = z.string().uuid();
const command = z.union([z.discriminatedUnion("decision", [
    z.object({ action: z.literal("decide"), release_id, decision: z.literal("approve") }).strict(),
    z.object({ action: z.literal("decide"), release_id, decision: z.literal("reject"), reason }).strict(),
]), z.discriminatedUnion("action", [
    z.object({ action: z.literal("submit"), preset_id: preset.preset_id, summary: z.string().trim().min(10).max(300).regex(/^[^\u0000-\u001f\uD800-\uDFFF]+$/u) }).strict(),
    z.object({ action: z.literal("cancel_release"), release_id }).strict(),
    z.object({ action: z.literal("withdraw_release"), release_id, reason }).strict(),
    z.object({ action: z.literal("adopt"), ...base, release_id }).strict(),
    z.object({ action: z.enum(["install", "remove"]), resource }).strict(),
    z.object({ action: z.literal("policy"), policy_revision: revision.or(z.literal(0)), withdrawn: z.array(component).max(component.options.length) }).strict(),
    z.object({ action: z.enum(["draft", "test"]), ...base, draft_id: z.string().uuid().nullable(), input }).strict(),
    z.object({ action: z.enum(["save", "discard"]), ...base, draft_id: z.string().uuid() }).strict(),
    z.object({ action: z.enum(["restore", "clone"]), ...preset }).strict(),
    z.object({ action: z.literal("evaluate"), preset_ids: z.array(z.string().uuid()).min(1).max(2) }).strict(),
    z.object({ action: z.literal("suspend"), preset_id: preset.preset_id, reason }).strict(),
    z.object({ action: z.enum(["resume", "retire"]), preset_id: preset.preset_id, reason: reason.optional() }).strict(),
    z.object({ action: z.literal("copy"), ...preset, source_run: z.string().uuid(),
        private_checkpoint: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict(),
])]) satisfies z.ZodType<AgentLibraryAction>;

export async function agentLibrary(db: Db, actor: string, workspace: string,
    change?: { input: unknown; email?: string | null }):
Promise<ServiceResult<AgentLibrary>> {
    const parsed = change && command.safeParse(change.input);
    if (parsed && !parsed.success) return failure("validation", "Check the starter, instructions, steps and sample terms.");
    const org = workspace === PERSONAL_WORKSPACE ? null : workspace;
    const pilot = process.env.NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID;
    const { data, error } = await db.rpc("agent_library", {
        p_actor: actor, p_org: org, p_data: parsed?.data ?? { action: "list" },
        p_memo: pilot && memoPilot(pilot, org, actor) ? pilot : null,
    });
    // The database rolls a refused change back, so record the refusal here. Leave out callers without
    // access, who must not be able to write to a firm's history.
    if (error?.code && ["P0001", AGENT_WITHDRAWN, VERSION_UNAVAILABLE].includes(error.code) && parsed && "preset_id" in parsed.data)
        await recordAudit(db, { userId: actor, userEmail: change?.email, orgId: org, action: "agent.version.denied", status: "failed",
            detail: { requested: parsed.data.action, version_id: parsed.data.preset_id, code: error.code } });
    if (error?.code === AGENT_WITHDRAWN) return agentWithdrawn();
    if (error?.code === VERSION_UNAVAILABLE) return versionUnavailable();
    if (error?.code === "P0002" || error?.code === "42501")
        return failure("not_found", "This resource is unavailable in your workspace.");
    if (["P0001", "55P03", "23505"].includes(error?.code ?? ""))
        return failure("conflict", "The setup changed. Refresh and review the latest version.");
    if (error) return internalFailure(error);
    const library = data as AgentLibrary;
    // The policy table holds the change itself. This copy puts it in the firm's activity history.
    if (parsed?.data.action === "policy" && org && library.policy && library.policy.revision > parsed.data.policy_revision)
        await recordAudit(db, { userId: actor, userEmail: change?.email, orgId: org, action: "org.agent_permissions.changed",
            detail: { org_id: org, revision: library.policy.revision, withdrawn: library.policy.withdrawn } });
    // The release rows hold the change. This copy puts it in the firm's activity history.
    if (parsed && org && ["submit", "decide", "withdraw_release", "cancel_release"].includes(parsed.data.action)) {
        const { action } = parsed.data;
        await recordAudit(db, { userId: actor, userEmail: change?.email, orgId: org, action: "org.agent_release.changed", detail: {
            org_id: org, change: action === "decide" && "decision" in parsed.data ? parsed.data.decision : action,
            ...("release_id" in parsed.data ? { release_id: parsed.data.release_id } : "preset_id" in parsed.data && { version_id: parsed.data.preset_id }) } });
    }
    return ok(library);
}
