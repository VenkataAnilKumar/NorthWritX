import { z } from "zod";
import type { MemoDraftVersion } from "@northwrit/contracts";
import { streamChatWithTools, type TokenUsage } from "../../lib/llm";

const instructions = "Apply the supplied statutory provision to the facts. Identify the means used for the supplier's offer and buyer's acceptance. Did the parties agree to require a different method? Decide whether the electronic form of both communications is permitted under this provision only. Use unknown or unclear if the facts do not resolve an issue. Return JSON.";
const channel = z.enum(["email", "paper", "unknown"]);
const answer = z.object({
    offer: channel, acceptance: channel, differentMethod: z.enum(["yes", "no", "unknown"]),
    electronicForm: z.enum(["permitted", "excluded", "unclear"]),
}).strict();
const responseSchema = {
    type: "object", required: Object.keys(answer.shape), additionalProperties: false,
    properties: Object.fromEntries(Object.entries(answer.shape).map(([key, schema]) =>
        [key, { type: "string", enum: schema.options }])),
};

// Convert the model's findings to bounded prose. A missing fact or adverse
// conclusion cannot silently turn into a positive recommendation.
export function application(result: unknown) {
    const fields = answer.parse(result);
    const { offer, acceptance, differentMethod, electronicForm } = fields;
    const analysis = [
        offer === "unknown" ? "The offer method is unclear." : `The supplier made the offer by ${offer}.`,
        acceptance === "unknown" ? "The reply method is unclear." : `The buyer communicated acceptance by ${acceptance}.`,
        differentMethod === "no" ? "The parties did not require a different method."
            : differentMethod === "yes" ? "The parties required another method." : "Check the parties’ choice of method.",
        electronicForm === "permitted" && offer === "email" && acceptance === "email" && differentMethod === "no"
            ? "On those facts the parties may express both communications electronically. This alone does not establish an enforceable contract."
            : "The proposed electronic exchange needs further review before reaching a conclusion on form.",
    ].join(" ");
    return { fields, analysis };
}

const endpoint = "http://127.0.0.1:11434/v1/chat/completions";

export async function generateMemo(payload: string, step: (action: string, value?: object) => Promise<unknown>,
    compose: (analysis: string) => MemoDraftVersion) {
    const started = Date.now();
    let reason = "unavailable";
    let usage: TokenUsage | undefined;
    let dispatched = false;
    let checking = false;
    const controller = new AbortController();
    const { signal } = controller;
    const deadline = setTimeout(() => { reason = "expired"; controller.abort(); }, 240000);
    const monitor = setInterval(async () => {
        if (checking || signal.aborted) return;
        checking = true;
        try {
            if (!await step("check")) controller.abort();
        } catch { controller.abort(); }
        finally { checking = false; }
    }, 600);

    const localOllamaFetch: typeof fetch = async (url, init) => {
        if (dispatched || String(url) !== endpoint || init?.method !== "POST" || typeof init.body !== "string")
            throw new Error("Unexpected memo transport");
        const request = JSON.parse(init.body);
        if (request.model !== "qwen2.5:3b" || request.tools?.length || request.messages?.length !== 2 ||
            request.messages[0]?.role !== "system" || request.messages[0].content !== instructions ||
            request.messages[1]?.role !== "user" || request.messages[1].content !== payload ||
            request.response_format?.type !== "json_schema" || request.stream !== true)
            throw new Error("Invalid memo scope");
        signal.throwIfAborted();
        if (!await step("dispatch")) throw new Error("Memo stopped");
        dispatched = true;
        return fetch(endpoint, {
            method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
            body: JSON.stringify({
                model: request.model, messages: request.messages, temperature: 0, stream: true,
                response_format: request.response_format, max_tokens: 112, stream_options: { include_usage: true },
            }),
            signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
        });
    };

    try {
        const result = await streamChatWithTools({
            model: "ollama/qwen2.5:3b", systemPrompt: instructions, messages: [{ role: "user", content: payload }],
            localOllamaFetch, responseSchema, abortSignal: signal,
            tools: [], maxIterations: 1, reasoning: "none", temperature: 0,
            callbacks: { onUsage: value => { usage = value; } },
        });
        signal.throwIfAborted();
        reason = "invalid_output";
        const { fields, analysis } = application(JSON.parse(result.fullText));
        if (!dispatched || !usage || usage.outputTokens < 1 || usage.outputTokens > 112 ||
            usage.inputTokens < 1 || usage.inputTokens > 2048)
            throw new Error("Rejected memo output");
        await step("finish", { draft: { ...compose(analysis), fields }, ...usage, elapsedMs: Date.now() - started });
    } catch {
        await step("fail", { reason, ...usage, elapsedMs: Date.now() - started });
    } finally {
        clearTimeout(deadline);
        clearInterval(monitor);
        controller.abort();
    }
}
