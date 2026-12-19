import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ResearchFiling } from "@northwrit/contracts";
import { researchFiling } from "@/app/lib/northwritApi";
import { ResearchFilingPanel } from "./ResearchFilingPanel";

vi.mock("@/app/lib/northwritApi", () => ({ researchFiling: vi.fn() }));
const preview = {
    state: "review", checkpoint: "a".repeat(64), digest: "b".repeat(64),
    expires_at: "2026-12-19T12:00:00Z", receipt: null, stop_requested: false, events: [],
    payload: {
        operation: "File memo", recipient: "Synthetic review team", destination: "Isolated test archive",
        revision: 2, content: { as_of: "2024-05-06", question: "How?", finding: "Sample finding", evidence: [] },
    },
} satisfies ResearchFiling;
beforeEach(() => vi.resetAllMocks());

it("shows the exact recipient, revision and content before a separate decision", async () => {
    vi.mocked(researchFiling).mockResolvedValueOnce({ state: "available" }).mockResolvedValueOnce(preview)
        .mockResolvedValueOnce({ ...preview, state: "completed", receipt: "record-1" });
    render(<ResearchFilingPanel projectId="matter" id="run" />);
    fireEvent.click(await screen.findByText("Review test filing"));
    expect(await screen.findByText("Synthetic review team")).toBeVisible();
    expect(screen.getByText("File memo · Revision 2")).toBeVisible();
    expect(screen.getByText(/Sample finding/)).toBeVisible();
    fireEvent.click(screen.getByText("Approve test filing"));
    expect(await screen.findByText("Receipt · record-1")).toBeVisible();
    expect(researchFiling).toHaveBeenLastCalledWith("matter", "run", expect.any(AbortSignal), {
        action: "approve", checkpoint: preview.checkpoint,
    });
    expect(screen.queryByText("Approve test filing")).toBeNull();
});

it("allows only a receipt check after an uncertain stop", async () => {
    vi.mocked(researchFiling).mockResolvedValue({ ...preview, state: "partial", stop_requested: true });
    render(<ResearchFilingPanel projectId="matter" id="run" />);
    fireEvent.click(await screen.findByText("Check receipt"));
    expect(researchFiling).toHaveBeenLastCalledWith("matter", "run", expect.any(AbortSignal), {
        action: "reconcile", checkpoint: preview.checkpoint,
    });
    expect(screen.queryByText("Approve test filing")).toBeNull();
    expect(screen.queryByText("Stop filing")).toBeNull();
});

it("hides a stale decision and recovers the receipt after a lost response", async () => {
    vi.mocked(researchFiling).mockResolvedValueOnce(preview).mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ ...preview, state: "completed", receipt: "record-2" });
    render(<ResearchFilingPanel projectId="matter" id="run" />);
    fireEvent.click(await screen.findByText("Approve test filing"));
    fireEvent.click(await screen.findByText("Reload filing"));
    expect(await screen.findByText("Receipt · record-2")).toBeVisible();
    expect(researchFiling).toHaveBeenCalledTimes(3);
});
