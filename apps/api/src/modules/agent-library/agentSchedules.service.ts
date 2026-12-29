import { z } from "zod";
import type { NoticeScheduleAction, NoticeSchedules } from "@northwrit/contracts";
import type { Db } from "../../lib/supabase";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { PERSONAL_WORKSPACE } from "../../lib/workspace";
import { AGENT_WITHDRAWN, agentWithdrawn, VERSION_UNAVAILABLE, versionUnavailable } from "./agentLibrary.service";

function knownZone(value: string) {
    try {
        return !!new Intl.DateTimeFormat("en", { timeZone: value });
    } catch {
        return false;
    }
}
const target = { source_run: z.string().uuid(), revision: z.number().int().min(1).max(2147483646) };
const timing = { action: z.literal("save"), ...target, revision: target.revision.or(z.literal(0)),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    // A named zone keeps the clock time across daylight-saving changes. An offset cannot.
    time_zone: z.string().max(64).regex(/^[A-Za-z]/).refine(knownZone) };
const command = z.union([
    z.object({ action: z.enum(["pause", "resume", "delete"]), ...target }).strict(),
    z.object({ ...timing, frequency: z.enum(["daily", "weekdays"]) }).strict(),
    z.object({ ...timing, frequency: z.literal("weekly"), day: z.number().int().min(1).max(7) }).strict(),
    z.object({ ...timing, frequency: z.literal("monthly"), day: z.number().int().min(1).max(28) }).strict(),
]) satisfies z.ZodType<NoticeScheduleAction>;

const conflicts: Record<string, string> = {
    evidence_changed: "The agreement, amendment or playbook changed. Start a new review in the Matter first.",
    setup_inactive: "Enable this setup in its Matter before scheduling it.",
    schedule_limit: "You have 20 schedules. Delete one before adding another.",
};

export async function noticeSchedules(db: Db, actor: string, workspace: string, change?: { input: unknown }):
Promise<ServiceResult<NoticeSchedules>> {
    const parsed = change && command.safeParse(change.input);
    if (parsed && !parsed.success) return failure("validation", "Choose how often, a time and a time zone for this schedule.");
    const { data, error } = await db.rpc("notice_schedules", {
        p_actor: actor, p_org: workspace === PERSONAL_WORKSPACE ? null : workspace, p_data: parsed ? parsed.data : { action: "list" },
    });
    if (error?.code === AGENT_WITHDRAWN) return agentWithdrawn();
    if (error?.code === VERSION_UNAVAILABLE) return versionUnavailable();
    if (error?.code === "P0002") return failure("not_found", "This schedule or its Matter is unavailable.");
    if (error?.code === "22023") return failure("validation", "Choose a time zone from the list.");
    if (error?.code === "P0001") return failure("conflict", conflicts[error.message] ?? "This schedule changed. Reload before continuing.");
    if (error) return internalFailure(error);
    return ok(data as NoticeSchedules);
}

/** Starts every due schedule. The database locks each one, so any number of workers can call this. */
export async function dispatchNoticeSchedules(db: Db) {
    // The bound stops one worker from holding the loop. The rest wait for the next poll.
    for (let handled = 0; handled < 200; handled++) {
        const { data, error } = await db.rpc("dispatch_notice_schedule");
        if (error) throw new Error("Unable to start scheduled reviews", { cause: error });
        if (!data) return;
    }
}
