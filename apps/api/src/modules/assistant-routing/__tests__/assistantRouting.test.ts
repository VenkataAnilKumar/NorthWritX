import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Db, DbJob } from "../../../lib/dbq/types";
import { handleWorkflowSuggestion, routingProfile, workflowSuggestion } from "../assistantRouting.service";

const stream = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/llm", () => ({ streamChatWithTools: stream }));
const rpc = vi.fn();
const db = { rpc } as unknown as Db;
const projectId = "10000000-0000-4000-a000-000000000001";
const orgId = "20000000-0000-4000-a000-000000000002";
const actor = { userId: "editor", projectId };
const job = { id: "job", attempts: 1, claimed_at: new Date().toISOString() } as DbJob;
const input = { request_id: projectId, task: "Compare notice" };
const transport = vi.fn();
const endpoint = "http://127.0.0.1:11434/v1/chat/completions";

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("NORTHWRIT_ROUTING_MATTER_ID", projectId);
    vi.stubEnv("NORTHWRIT_ROUTING_ORG_ID", orgId);
    vi.stubEnv("NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", projectId);
    vi.stubGlobal("fetch", transport);
    rpc.mockImplementation(async (_, args) => ({
        data: args.p_action === "take" ? { task: input.task } : true, error: null,
    }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([
    ["NODE_ENV", "production"], ["NORTHWRIT_ROUTING_MATTER_ID", ""],
    ["NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", orgId], ["NORTHWRIT_SHIELD_ORG_ID", orgId.toUpperCase()],
    ["LOG_RAW_LLM_STREAM", "true"], ["RAW_LLM_STREAM_LOG_DIR", "/tmp"],
    ["NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", projectId],
])("disables the pilot with %s", async (key, value) => {
    expect(routingProfile()).toEqual({ projectId, orgId });
    vi.stubEnv(key, value);
    expect(routingProfile()).toBeNull();
    expect(await workflowSuggestion(db, actor, "latest")).toMatchObject({ kind: "not_found" });
    expect(rpc).not.toHaveBeenCalled();
});

it.each([{ task: " " }, { task: "\u0000" }, { task: "a".repeat(501) }, { model: "other" },
    { tools: [] }, { messages: [] }, { request_id: "invalid" }])("rejects invalid or extra parameters %o", async extra => {
    expect(await workflowSuggestion(db, actor, "start", undefined, { ...input, ...extra })).toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
});

const memory = { line: 1, revision: 2, hash: "b".repeat(64) };
it.each([{ line: -1 }, { line: 0 }, { revision: 1.5 }, { hash: "bad" }, { text: "unsafe" },
    { projectId }, { scope: "user" }])("rejects unsafe memory selection %o", async extra => {
    expect(await workflowSuggestion(db, actor, "start", undefined, { ...input, memory: { ...memory, ...extra } }))
        .toMatchObject({ kind: "validation" });
    expect(rpc).not.toHaveBeenCalled();
});

it("binds the selection to the configured Matter and reports stale memory", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "P0003" } });
    expect(await workflowSuggestion(db, actor, "start", undefined, { ...input, memory })).toMatchObject({ kind: "conflict" });
    expect(rpc).toHaveBeenCalledWith("assistant_routing_run", expect.objectContaining({
        p_memory: memory, p_org: orgId, p_actor: actor.userId, p_project: projectId,
    }));
});

it("does not infer on a missing or stale lease", async () => {
    await expect(handleWorkflowSuggestion(db, { ...job, claimed_at: null })).rejects.toThrow(/lease/);
    rpc.mockResolvedValueOnce({ data: null });
    await handleWorkflowSuggestion(db, job);
    expect(stream).not.toHaveBeenCalled();
});

function model(url = endpoint, output = '{"route":"notice"}', tokens = 10) {
    stream.mockImplementation(async opts => {
        await opts.localOllamaFetch(url, {
            method: "POST", headers: { authorization: "discard" },
            body: JSON.stringify({
                messages: [{ role: "system", content: opts.systemPrompt }, ...opts.messages],
                response_format: { type: "json_schema" }, model: "qwen2.5:3b", stream: true,
            }),
        });
        opts.callbacks.onUsage({ inputTokens: 100, outputTokens: tokens });
        return { fullText: output };
    });
}

it("does not follow a provider change or dispatch a cancelled request", async () => {
    model("https://example.invalid");
    await handleWorkflowSuggestion(db, job);
    expect(rpc.mock.calls.at(-1)?.[1].p_action).toBe("fail");
    model();
    rpc.mockResolvedValueOnce({ data: input }).mockResolvedValueOnce({ data: null });
    await handleWorkflowSuggestion(db, job);
    expect(transport).not.toHaveBeenCalled();
    expect(rpc.mock.calls.some(([, args]) => args.p_action === "finish")).toBe(false);
});

it.each([['{"route":"https://example.invalid"}', 10], ['{"route":"notice","url":"bad"}', 10],
    ['{"route":"research"}', 25], ["malformed", 3]] as const)("rejects unsafe responses or usage %s", async (text, tokens) => {
    model(endpoint, text, tokens);
    await handleWorkflowSuggestion(db, job);
    expect(transport).toHaveBeenCalledOnce();
    expect(transport.mock.calls[0][1].headers).toEqual({ "Content-Type": "application/json" });
    expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ p_action: "fail", p_result: { reason: "invalid_output" } });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(text);
});
