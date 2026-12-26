import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ResearchRun } from "@northwrit/contracts";
import { decideResearchRun, readResearchRun } from "@/app/lib/northwritApi";
import { ResearchRunView } from "./ResearchRuns";

vi.mock("@/app/lib/northwritApi", () => ({ decideResearchRun: vi.fn(), readResearchRun: vi.fn() }));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: vi.fn() }));

const evidence = { version_id: "v", section_id: "s", source_id: "fixture", content_sha256: "a".repeat(64) };
const run: ResearchRun = {
    id: "run", created_at: "2026-12-19T01:00:00Z", status: "review", revision: 2,
    input: { as_of: "2024-05-01", version_id: "v", question: "How?", finding: "Draft", evidence: [evidence] },
    passages: [{
        ...evidence, jurisdiction: "CA-ON", title: "Test", source_type: "synthetic_statute", text: "Synthetic text",
        effective_from: "2024-01-01", effective_until: "2025-01-01",
    }],
    events: [{ at: "2026-12-19T01:00:00Z", event: "checked", revision: 2 }],
    checkpoint: "b".repeat(64), review_until: "2026-12-19T01:30:00Z", memo_id: null,
};
beforeEach(() => vi.resetAllMocks());

it("recovers a lost decision response by reloading the durable outcome without submitting again", async () => {
    vi.mocked(readResearchRun).mockResolvedValueOnce(run)
        .mockResolvedValueOnce({ ...run, status: "completed", memo_id: "saved" });
    vi.mocked(decideResearchRun).mockRejectedValueOnce(new Error("Offline"));
    render(<ResearchRunView projectId="matter" id="run" />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve and save memo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Reload before trying another decision");
    expect(screen.queryByText("Draft")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload check" }));
    expect(await screen.findByRole("link", { name: "Open saved memo" })).toHaveAttribute("href", "/projects/matter/research?memo=saved");
    expect(decideResearchRun).toHaveBeenCalledTimes(1);
    expect(decideResearchRun).toHaveBeenCalledWith("matter", "run", {
        action: "approve", revision: 2, checkpoint: run.checkpoint,
    }, expect.any(AbortSignal));
});

it("withholds approval when the pinned sources are unavailable", async () => {
    vi.mocked(readResearchRun).mockResolvedValue({ ...run, passages: [] });
    render(<ResearchRunView projectId="matter" id="run" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("pinned passages are unavailable");
    expect(screen.queryByRole("button", { name: "Approve and save memo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop run" })).toBeEnabled();
});

it("does not offer another retry once the run reaches its revision limit", async () => {
    vi.mocked(readResearchRun).mockResolvedValue({ ...run, revision: 5, status: "partial", checkpoint: null,
        events: [{ at: run.created_at, revision: 5, event: "expired" }] });
    render(<ResearchRunView projectId="matter" id="run" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Review expired. Check limit reached");
    expect(screen.queryByRole("button", { name: "Retry check" })).toBeNull();
});
