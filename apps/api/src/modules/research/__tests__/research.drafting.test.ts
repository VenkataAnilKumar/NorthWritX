import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MemoDraftRun } from "@northwrit/contracts";
import type { Db } from "../../../lib/dbq/types";
import { ok } from "../../../lib/serviceResult";
import { exportMemo, memoOperation, memoPilot, memoVersion, scenario } from "../research.drafting";
import { application } from "../research.inference";
import { ontarioPassages } from "../research.ontario";
import { renderMemo } from "../research.memoDocx";

vi.mock("../research.memoDocx", () => ({ renderMemo: vi.fn(async () => Buffer.from("prepared")) }));
vi.mock("../../../lib/dbq/runner", () => ({ dbJobsEnabled: () => true }));

const projectId = "11111111-1111-4111-8111-111111111111";
const org = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const actor = { projectId, userId };
const rpc = vi.fn();
const db = { rpc } as unknown as Db;
const fields = { offer: "email", acceptance: "email", differentMethod: "no", electronicForm: "permitted" };

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", projectId);
    vi.stubEnv("NORTHWRIT_MEMO_ORG_ID", org);
    vi.stubEnv("NORTHWRIT_MEMO_REVIEWER_ID", userId);
    vi.stubEnv("NORTHWRIT_MEMO_MODEL", "ollama/qwen2.5:3b");
});
afterEach(() => { vi.unstubAllEnvs(); });

it("keeps all quotations verbatim, maps the application to s. 19 and limits the inference", () => {
    const { analysis } = application(fields);
    const draft = memoVersion(analysis, ontarioPassages);
    expect(analysis).toContain("does not establish an enforceable contract");
    expect(draft.claims.map(c => c.source)).toEqual([0, 0, 1, 2, 3, 4]);
    expect(draft.claims.filter((_, i) => i !== 1).map(c => c.text)).toEqual(ontarioPassages.map(p => p.text));
    expect(draft.finding).toContain("© King's Printer for Ontario, 2000. This reproduction is not an official version.");
});

it("never silently resolves an adverse or incomplete response in favour of electronic form", () => {
    for (const change of [{ differentMethod: "yes" }, { offer: "paper" }, { acceptance: "unknown" },
        { electronicForm: "excluded" }, { electronicForm: "unclear" }, { differentMethod: "unknown" }]) {
        expect(application({ ...fields, ...change }).analysis).toContain("needs further review");
    }
    expect(() => application({ ...fields, citation: "invented" })).toThrow();
    expect(() => application({ ...fields, acceptance: "telephone" })).toThrow();
    expect(() => application({ offer: "email" })).toThrow();
});

it("rejects supplied answers, incomplete coverage and citations in edits before mutation", async () => {
    const input = { ...scenario, id: userId };
    expect(await memoOperation(db, actor, ontarioPassages, "start", undefined, { ...input, finding: "answer" }))
        .toMatchObject({ kind: "validation" });
    expect(await memoOperation(db, actor, ontarioPassages.slice(1), "start", undefined, input))
        .toMatchObject({ kind: "conflict" });
    for (const analysis of ["See s. 10", "As stated in section 20", "Source [1]", "https://example.org", "Hidden\u0000text"]) {
        expect(await memoOperation(db, actor, ontarioPassages, "decide", userId,
            { action: "revise", revision: 1, checkpoint: "a".repeat(64), analysis })).toMatchObject({ kind: "validation" });
    }
    expect(rpc).not.toHaveBeenCalled();
});

it("excludes production, other reviewers, Shield and raw provider logging", async () => {
    expect(memoPilot(projectId, org, userId)).toBe(true);
    expect(memoPilot(projectId, org, projectId)).toBe(false);
    vi.stubEnv("LOG_RAW_LLM_STREAM", "true");
    expect(await memoOperation(db, actor, ontarioPassages, "decide", userId,
        { action: "draft", revision: 1, checkpoint: "a".repeat(64) })).toMatchObject({ kind: "unavailable" });
    vi.stubEnv("NORTHWRIT_SHIELD_ORG_ID", org);
    expect(memoPilot(projectId, org, userId)).toBe(false);
    vi.stubEnv("NORTHWRIT_SHIELD_ORG_ID", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(memoPilot(projectId, org, userId)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
});

it("withholds a rendered file if the checkpoint changes during export", async () => {
    const run = { status: "completed", checkpoint: "old", passages: ontarioPassages } as MemoDraftRun;
    const read = vi.fn().mockResolvedValueOnce(ok(run)).mockResolvedValueOnce(ok({ ...run, checkpoint: "new" }));
    expect(await exportMemo(read, "old")).toMatchObject({ kind: "conflict" });
    expect(read).toHaveBeenCalledTimes(2);
    expect(renderMemo).toHaveBeenCalledTimes(1);
});
