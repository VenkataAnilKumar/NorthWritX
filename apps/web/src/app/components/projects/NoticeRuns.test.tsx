import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { NoticeRuns } from "./NoticeRuns";

const client = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), decide: vi.fn() }));
vi.mock("@/app/lib/northwritApi", async importOriginal => ({
    ...await importOriginal<typeof import("@/app/lib/northwritApi")>(),
    noticeRunApi: () => client, getDocumentFileUrl: (doc: string, version: string) => `/files/${doc}/${version}`,
}));

const props = {
    projectId: "project", productId: "draft", versionId: "v1", selected: "run",
    onSelect: vi.fn(), disabled: false, onOpenReport: vi.fn(),
};
const evidence = (id: string) => ({ days: id === "agreement" ? 30 : 47, excerpt: id + " excerpt", source: { filename: id, document_id: id, version_id: id + "-v1" } });
const ready = {
    id: "run", status: "review", revision: 1, checkpoint: "digest", report: "Private report text", events: [],
    review_until: new Date(Date.now() + 600000).toISOString(), current_scope: true,
    finding: { excess_days: 2, original: evidence("agreement"), amendment: evidence("amendment"),
        rule: { ceiling_days: 45, playbook_name: "Policy", name: "Notice", criteria: "No more than 45 days." } },
};

beforeEach(() => { vi.resetAllMocks(); });

it("lists private reviews without loading any quoted text until selected", async () => {
    client.list.mockResolvedValue([ready]);
    render(<NoticeRuns {...props} selected={null} />);
    fireEvent.click(await screen.findByRole("button", { name: /Reopen review/ }));
    expect(props.onSelect).toHaveBeenCalledWith("run");
    expect(client.read).not.toHaveBeenCalled();
    expect(screen.queryByText(ready.report)).toBeNull();
});

it("pins the source links, sends only the decision and recovers an uncertain save by reading", async () => {
    client.read.mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, status: "completed", report_id: "saved" });
    client.decide.mockRejectedValueOnce(new Error("lost connection"));
    render(<NoticeRuns {...props} />);
    expect(await screen.findByRole("link", { name: /amendment/ })).toHaveAttribute("href", "/files/amendment/amendment-v1");
    fireEvent.click(screen.getByRole("button", { name: "Save report to Matter" }));
    await screen.findByRole("alert");
    expect(screen.queryByText(ready.report)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload reviews" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open saved report" }));
    expect(props.onOpenReport).toHaveBeenCalledWith("saved");
    expect(client.decide).toHaveBeenCalledTimes(1);
    expect(client.decide).toHaveBeenCalledWith("run", { action: "save", revision: 1, checkpoint: "digest" });
});

it.each([{ current_scope: false }, { expired: true, revision: 5 }])("hides stale content and blocks unsafe retry for %o", async change => {
    client.read.mockResolvedValue({ ...ready, ...change });
    render(<NoticeRuns {...props} />);
    await screen.findByRole("button", { name: "Stop run" });
    expect(screen.queryByText(ready.report)).toBeNull();
    expect(screen.queryByRole("button", { name: /Save report|Retry preparation/ })).toBeNull();
});

it.each([{ status: "review" }, { status: "partial", events: [{ event: "agent_withdrawn", revision: 1, at: "2026-12-29T10:00:00Z" }] }])(
    "withholds the report and explains a withdrawal for %o", async change => {
        client.read.mockResolvedValue({ ...ready, report: null, finding: null, checkpoint: null, withdrawn: ["notice-report@1"], ...change });
        render(<NoticeRuns {...props} />);
        expect(await screen.findByRole("alert")).toHaveTextContent("An administrator has withdrawn part of this review.");
        expect(screen.queryByRole("button", { name: /Save report|Retry preparation/ })).toBeNull();
        expect(screen.getByRole("button", { name: "Stop run" })).toBeEnabled();
        if (change.events) expect(screen.getByText("Stopped because an administrator withdrew part of this review")).toBeInTheDocument();
    });

it("stops polling when a queued run is cancelled", async () => {
    client.read.mockResolvedValue({ ...ready, status: "queued" });
    client.decide.mockResolvedValue({ ...ready, status: "cancelled" });
    render(<NoticeRuns {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop run" }));
    await screen.findByText(/Stopped ·/);
    expect(client.read.mock.calls[0][1].aborted).toBe(true);
    expect(client.decide).toHaveBeenCalledWith("run", { action: "cancel", revision: 1 });
});

it("shows the persisted handoff on a reopened run, including after a save", async () => {
    client.read.mockResolvedValue({ ...ready, status: "completed", report_id: "saved", report: null, handoff: {
        coordinator: "master@1", evidence: "evidence-review@1", review: "contract-review@1",
        drafting: "work-product-drafting@1", skill: "notice-report@1",
    } });
    render(<NoticeRuns {...props} />);
    fireEvent.click(await screen.findByText("Assistant handoff"));
    expect(screen.getByText(/Master Agent · master@1/)).toBeVisible();
    expect(screen.getByText(/Assigned notice-report@1/)).toBeVisible();
    expect(screen.queryByText(ready.report)).toBeNull();
    expect(client.decide).not.toHaveBeenCalled();
});

it("shows selected evidence in place only for a current review without making a decision", async () => {
    client.read.mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, current_scope: false });
    const view = render(<NoticeRuns {...props} />);
    const inspect = await screen.findByText("Inspect clauses and playbook rule");
    fireEvent.click(inspect);
    expect(screen.getByText("agreement excerpt")).toBeVisible();
    expect(screen.getByText("amendment excerpt")).toBeVisible();
    expect(screen.getByText("No more than 45 days.")).toBeVisible();
    expect(client.decide).not.toHaveBeenCalled();
    view.unmount();
    render(<NoticeRuns {...props} />);
    expect(await screen.findByText(/evidence or access changed/)).toBeVisible();
    expect(screen.queryByText("amendment excerpt")).toBeNull();
    expect(screen.queryByText("No more than 45 days.")).toBeNull();
});

const failed = { ...ready, status: "failed", report: null, checkpoint: null, handoff: {
    coordinator: "master@1", evidence: "evidence-review@1", review: "contract-review@1", skill: "notice-report@1",
    drafting: "findings-drafting@1", critic: "completeness-critic@1", max_passes: 2,
} };

it.each(["missing_schedule", "unsupported_claim"])("requires a new review after %s", async event => {
    client.read.mockResolvedValue({ ...failed, events: [{ event, revision: 1, at: "2026-12-21" }] });
    render(<NoticeRuns {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Report withheld.*start a new review/);
    expect(screen.queryByRole("button", { name: "Retry preparation" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save report to Matter" })).toBeNull();
});

it.each([1, 2])("limits retries for interrupted preparation on attempt %i", async revision => {
    client.read.mockResolvedValue({ ...failed, revision, events: [{ event: "worker_failed", revision, at: "2026-12-21" }] });
    render(<NoticeRuns {...props} />);
    await screen.findByText(`Attempt ${revision} of 2`, { exact: false });
    expect(Boolean(screen.queryByRole("button", { name: "Retry preparation" }))).toBe(revision < 2);
});
