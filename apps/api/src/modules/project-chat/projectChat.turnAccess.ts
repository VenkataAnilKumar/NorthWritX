import { checkProjectAccess, ensureChatAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { abortable } from "../../lib/abortable";
import type { Db } from "../../lib/supabase";

const ACCESS_POLL_MS = 2_000;
const ACCESS_DEADLINE_MS = 5_000;

export function monitorProjectChatAccess({ db, projectId, chatId, userId, userEmail, allowDocumentMutation }: {
    db: Db;
    projectId: string;
    chatId: string;
    userId: string;
    userEmail?: string;
    allowDocumentMutation: boolean;
}) {
    const revoked = new AbortController();
    let pending: Promise<void> | undefined;
    let finished = false;

    async function permitted() {
        const project = await checkProjectAccess(projectId, userId, userEmail, db);
        if (!project.ok || (allowDocumentMutation && !can(project.projectRole, "content.edit"))) return false;
        const { data: chat, error } = await db.from("chats").select("id, user_id, project_id, org_id")
            .eq("id", chatId).maybeSingle();
        if (error || chat?.project_id !== projectId) return false;
        const access = await ensureChatAccess(chat, userId, userEmail, db);
        return access.ok && can(access.projectRole, "content.edit");
    }

    function refresh() {
        if (finished || revoked.signal.aborted) return Promise.resolve();
        // Share the current check across the timer and generation checkpoints.
        pending ??= abortable(permitted(), AbortSignal.timeout(ACCESS_DEADLINE_MS)).catch(() => false).then(allowed => {
            if (!allowed && !finished) revoked.abort();
        }).finally(() => { pending = undefined; });
        return pending;
    }

    const timer = setInterval(() => { void refresh(); }, ACCESS_POLL_MS);
    timer.unref();
    return {
        signal: revoked.signal,
        async check() {
            await refresh();
            revoked.signal.throwIfAborted();
        },
        finish() {
            finished = true;
            clearInterval(timer);
        },
    };
}
