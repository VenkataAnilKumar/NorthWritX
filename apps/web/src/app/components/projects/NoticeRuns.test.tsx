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
const evidence = (id: string) => ({ excerpt: id + " excerpt", source: { filename: id, document_id: id, version_id: id + "-v1" } });
const ready = {
    id: "run", status: "review", revision: 1, checkpoint: "digest", report: "Private report text", events: [],
    review_until: new Date(Date.now() + 600000).toISOString(), current_scope: true,
    finding: { original: evidence("agreement"), amendment: evidence("amendment"),
        rule: { playbook_name: "Policy", name: "Notice", criteria: "No more than 45 days." } },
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
