import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MemoAgent } from "./MemoAgent";

const api = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), submit: vi.fn(), file: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/lib/northwritApi", () => ({ memoAgentApi: () => api }));
vi.mock("@/app/lib/userFacingError", () => ({ userFacingApiError: () => "Unable to load" }));
vi.mock("./ResearchPassageLink", () => ({
    PassageCard: () => <blockquote>Authority</blockquote>, PassageLink: () => <span>Open citation</span>,
    researchPath: () => "/research",
}));

const claims = ["Rule", "Application", "Consent", "Other law", "Requirements", "Exclusions"]
    .map((heading, i) => ({ heading, source: Math.max(0, i - 1), text: "Original " + heading }));
const run = {
    id: "run", status: "review", revision: 1, checkpoint: "pin", events: [],
    passages: Array.from({ length: 5 }, (_, i) => ({ section_id: String(i) })),
    input: { phase: "claims", attempts: 1, question: "Question", versions: [{ claims, finding: "Full draft" }] },
};

beforeEach(() => { vi.resetAllMocks(); });

it("requires six explicit decisions and reasons for the active revision", async () => {
    api.read.mockResolvedValue(run);
    api.submit.mockResolvedValue({ ...run, input: { ...run.input, phase: "approval" }, events: [{ event: "assessed" }] });
    render(<MemoAgent projectId="matter" id="run" />);
    expect(await screen.findByRole("button", { name: "Request changes" })).toBeDisabled();
    const states = screen.getAllByRole("combobox");
    expect(states).toHaveLength(6);
    states.forEach(select => fireEvent.change(select, { target: { value: "verified" } }));
    const save = screen.getByRole("button", { name: "Save CiteCheck" });
    const reasons = screen.getAllByLabelText(/^Reason ·/);
    reasons.forEach((input, i) => {
        expect(save).toBeDisabled();
        fireEvent.change(input, { target: { value: "Evidence " + i } });
    });
    fireEvent.click(save);
    const approve = await screen.findByRole("button", { name: "Approve and save memo" });
    expect(api.submit).toHaveBeenCalledWith("run", { action: "assess", checkpoint: "pin", revision: 1,
        checks: claims.map((_, i) => ({ state: "verified", rationale: "Evidence " + i })) });
    fireEvent.change(screen.getByLabelText("Edit application"), { target: { value: "A revised conclusion" } });
    expect(approve).toBeDisabled();
    expect(screen.getByRole("button", { name: "Submit revision" })).toBeEnabled();
});

it("offers recovery without approval or export when coverage is incomplete", async () => {
    api.read.mockResolvedValue({ ...run, status: "partial", checkpoint: null, passages: [],
        input: { ...run.input, versions: [] } });
    render(<MemoAgent projectId="matter" id="run" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("blocked");
    expect(screen.getByRole("button", { name: "Reopen review" })).toBeEnabled();
    expect(screen.queryByText("Full draft")).not.toBeInTheDocument();
    expect(screen.queryByText(/Approve and save|Download approved/)).not.toBeInTheDocument();
});

it("recovers from a failed read without replaying a decision", async () => {
    api.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(run);
    render(<MemoAgent projectId="matter" id="run" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reload memo runs" }));
    await waitFor(() => expect(screen.getAllByRole("combobox")).toHaveLength(6));
    expect(api.submit).not.toHaveBeenCalled();
});

it("keeps the starter separate from the inbox and links the same private run to Research", async () => {
    api.list.mockResolvedValue({ scenario: { question: "Question" }, enabled: true, runs: [
        { id: "run", last_event: "drafted", revision: 1, updated_at: "2026-12-21", status: "review" },
    ] });
    const index = render(<MemoAgent projectId="matter" agents />);
    await screen.findByRole("button", { name: "Retrieve memo sources" });
    expect(screen.queryByRole("region", { name: "Runs" })).not.toBeInTheDocument();
    index.unmount();
    api.read.mockResolvedValue(run);
    render(<MemoAgent projectId="matter" id="run" agents />);
    expect(await screen.findByRole("link", { name: "Open run in Research" })).toHaveAttribute("href", "/research?draft=run");
    expect(screen.queryByText("Create Folio draft")).not.toBeInTheDocument();
});

it("binds the Folio request to the approved checkpoint and reopens the existing product", async () => {
    const saved = { ...run, memo_id: "memo", status: "completed", input: { ...run.input, phase: "approval" } };
    api.read.mockResolvedValue(saved);
    api.submit.mockResolvedValue({ ...saved, folio_id: "product" });
    render(<MemoAgent projectId="matter" id="run" agents />);
    fireEvent.click(await screen.findByRole("button", { name: "Create Folio draft" }));
    expect(api.submit).toHaveBeenCalledWith("run", { action: "folio", revision: 1, checkpoint: "pin" });
    expect(await screen.findByRole("link", { name: "Open Folio draft" })).toHaveAttribute("href", "/projects/matter/drafts?product=product");
    expect(screen.queryByText("Create Folio draft")).not.toBeInTheDocument();
});
