import { afterEach, expect, it, vi } from "vitest";
import { decideResearchRun, listResearchRuns, readResearchRun, startResearchRun } from "./northwritApi";

vi.mock("./errorReporting", () => ({
    trackPendingRequest: () => () => {}, reportApiFailure: vi.fn(), reportNetworkFailure: vi.fn(),
}));
afterEach(() => vi.unstubAllGlobals());

it("keeps draft data out of URLs and binds the decision to the displayed checkpoint", async () => {
    const fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const base = "/api/projects/matter%2Fx/research/runs";
    const input = {
        id: "request", as_of: "2024-06-01", question: "Question", finding: "Private finding", version_id: "v1",
        evidence: [{ source_id: "test", section_id: "s1", version_id: "v1", content_sha256: "a".repeat(64) }],
    };
    const decision = { action: "approve", revision: 3, checkpoint: "b".repeat(64) } as const;
    const common = { cache: "no-store", credentials: "include" };

    await startResearchRun("matter/x", input, signal);
    expect(fetchMock).toHaveBeenLastCalledWith(base, expect.objectContaining({ ...common, method: "POST", body: JSON.stringify(input) }));
    await listResearchRuns("matter/x", signal);
    expect(fetchMock).toHaveBeenLastCalledWith(base, expect.objectContaining(common));
    await readResearchRun("matter/x", "run/y", signal);
    expect(fetchMock).toHaveBeenLastCalledWith(base + "/run%2Fy", expect.objectContaining(common));
    await decideResearchRun("matter/x", "run/y", decision, signal);
    expect(fetchMock).toHaveBeenLastCalledWith(base + "/run%2Fy/decisions", expect.objectContaining({
        ...common, method: "POST", body: JSON.stringify(decision),
    }));
});
