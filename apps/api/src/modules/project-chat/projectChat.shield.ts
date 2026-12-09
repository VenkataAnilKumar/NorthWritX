import { randomUUID } from "node:crypto";
import { insertAuditEvent, type AuditEventInput } from "../../lib/audit";
import { UserFacingError } from "../../lib/userFacingError";
import type { Db } from "../../lib/supabase";

export const SHIELD_MODEL = "ollama/qwen2.5:3b";
const POLICY_REVISION = "matter-term-lookup-v1";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function matterShieldProfile(orgId: string | null) {
    const configuredOrg = process.env.NORTHWRIT_SHIELD_ORG_ID;
    if (!configuredOrg || configuredOrg !== orgId) return null;
    const matterId = process.env.NORTHWRIT_SHIELD_MATTER_ID;
    const pairs = (process.env.NORTHWRIT_SHIELD_DOCUMENT_VERSIONS ?? "").split(",");
    const versions = new Map<string, string>();
    for (const pair of pairs) {
        const [documentId, versionId, extra] = pair.split(":");
        if (!uuid.test(documentId ?? "") || !uuid.test(versionId ?? "") || extra !== undefined)
            throw new Error("Invalid Shield document version configuration.");
        versions.set(documentId, versionId);
    }
    if (!matterId || !uuid.test(matterId) || pairs.length !== 2 || versions.size !== 2)
        throw new Error("Invalid Shield Matter configuration.");
    return { matterId, versions };
}

export async function checkShieldMatterVersions(
    db: Db,
    profile: NonNullable<ReturnType<typeof matterShieldProfile>>,
) {
    const { data, error } = await db.from("documents").select("id, current_version_id")
        .eq("project_id", profile.matterId)
        .eq("status", "ready")
        .in("id", [...profile.versions.keys()]);
    if (error) throw error;
    if (data?.length !== profile.versions.size ||
        !data.every(row => profile.versions.get(row.id) === row.current_version_id)) {
        throw new UserFacingError("A selected source changed or is no longer available.");
    }
}

export async function auditShieldDenial(
    db: Db,
    actor: AuditEventInput,
    requestId: string,
    reason: "outside_profile" | "ineligible_version",
) {
    await insertAuditEvent(db, {
        ...actor,
        status: "failed",
        detail: { requestId, policyRevision: POLICY_REVISION, decision: "deny", reason },
    });
}

export function shieldFetch(
    db: Db,
    actor: AuditEventInput,
    requestId: string,
    checkAccess: () => Promise<void>,
): typeof fetch {
    return async (input, init) => {
        const attemptId = randomUUID();
        const detail = { requestId, attemptId, policyRevision: POLICY_REVISION };
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.href !== "http://127.0.0.1:11434/v1/chat/completions") {
            await insertAuditEvent(db, {
                ...actor,
                status: "failed",
                detail: { ...detail, decision: "deny", reason: "unapproved_destination" },
            });
            throw new UserFacingError("Shield blocked the model destination.");
        }

        await checkAccess();
        await insertAuditEvent(db, {
            ...actor,
            detail: { ...detail, decision: "allow", route: "local_ollama" },
        });
        const started = Date.now();
        let response: Response | undefined;
        try {
            await checkAccess();
            response = await fetch(input, { ...init, redirect: "error" });
            return response;
        } finally {
            await insertAuditEvent(db, {
                ...actor,
                action: "shield.transport_outcome",
                status: response?.ok ? "completed" : "failed",
                detail: {
                    ...detail,
                    route: "local_ollama",
                    outcome: response?.ok ? "response_received" : "request_failed",
                    elapsedMs: Date.now() - started,
                },
            });
        }
    };
}
