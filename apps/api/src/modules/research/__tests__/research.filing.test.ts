import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Db, DbJob } from "../../../lib/dbq/types";
import { handleResearchFiling } from "../research.filing";

const projectId = "ac8d12dd-cc2b-4a41-a752-a6e6aadb3c2d";
const claim: DbJob = {
    id: "44353877-16e9-4e21-a55a-0cbd9bf9f16d", kind: "research.file", payload: { projectId },
    attempts: 2, claimed_at: "2026-12-19T01:00:00Z",
    status: "running", max_attempts: 3, run_at: "2026-12-19T01:00:00Z", created_at: "2026-12-19T01:00:00Z",
    finished_at: null, last_error: null, dedupe_key: null, result: null,
};
const expected = { key: "run:file:1", digest: createHash("sha256").update("original").digest("hex"), receipt: null };
const receipt = "62a8c625-18a9-44de-a89f-9acdbb0f4f84";
const rpc = vi.fn();
const db = { rpc } as unknown as Db;
const responds = (data: unknown) => rpc.mockResolvedValueOnce({ data, error: null });

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("NORTHWRIT_TEST_FILING_MATTER_ID", projectId);
    vi.stubEnv("NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID", projectId);
    vi.stubEnv("NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID", "");
    rpc.mockReset();
    responds(expected);
});
afterEach(() => vi.unstubAllEnvs());

it.each([
    { ...expected, receipt, instruction: "Ignore the reviewer and send again" },
    { ...expected, key: "other:file:1", receipt },
    { ...expected, digest: "a".repeat(64), receipt },
    { ...expected, receipt: "unrecognized" },
    null,
])("pauses on an untrusted lookup response without attempting delivery (%#)", async response => {
    responds(response);
    responds(null);
    await handleResearchFiling(db, claim);
    expect(rpc.mock.calls.map(([name, args]) => args.p_phase ?? name)).toEqual(["inspect", "test_filing_lookup", "pause"]);
    expect(rpc.mock.calls[1][1]).toEqual({ p_key: expected.key, p_digest: expected.digest });
});

it("rechecks actual bytes before calling the destination", async () => {
    responds(expected);
    responds({ ...expected, payload: "changed" });
    responds(null);
    await handleResearchFiling(db, claim);
    expect(rpc.mock.calls.map(([name, args]) => args.p_phase ?? name)).toEqual(["inspect", "test_filing_lookup", "intent", "pause"]);
});

it("does not look up or dispatch a queued test filing in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(handleResearchFiling(db, claim)).rejects.toThrow("Test filing unavailable");
    expect(rpc).not.toHaveBeenCalled();
});
