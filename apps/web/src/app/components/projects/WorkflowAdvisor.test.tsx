import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WorkflowAdvisor } from "./WorkflowAdvisor";

const client = vi.hoisted(() => ({ latest: vi.fn(), read: vi.fn(), start: vi.fn(), cancel: vi.fn() }));
vi.mock("@/app/lib/northwritApi", async importOriginal => ({
    ...await importOriginal<typeof import("@/app/lib/northwritApi")>(),
    workflowSuggestions: () => client,
}));
const now = new Date().toISOString();
const run = { id: "one", created_at: now, status: "running", events: [{ event: "queued", at: now }] };

beforeEach(() => { vi.resetAllMocks(); });

it("sends only a trimmed goal and request id, then stops the pending run", async () => {
    client.latest.mockResolvedValueOnce(null);
    client.start.mockResolvedValue(run);
    client.cancel.mockResolvedValue({ ...run, status: "cancelled" });
    render(<WorkflowAdvisor projectId="sample" />);
    fireEvent.change(await screen.findByLabelText("Describe one task"), { target: { value: "  compare notice  " } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest workflow" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop suggestion" }));
    expect(client.start).toHaveBeenCalledWith({ task: "compare notice", request_id: expect.any(String) });
    expect(client.cancel).toHaveBeenCalledWith("one");
    expect(client.latest).toHaveBeenCalledOnce();
    await screen.findByText(/Stopped. No suggestion/);
    expect(screen.queryByRole("link")).toBeNull();
});

it("restores only a fixed Matter destination and hides the old choice during new input", async () => {
    client.latest.mockResolvedValue({ ...run, status: "completed", route: "research",
        events: [{ event: "suggested", at: now, inputTokens: 124, outputTokens: 8, elapsedMs: 1000 }] });
    render(<WorkflowAdvisor projectId="sample" />);
    expect(await screen.findByRole("link")).toHaveAttribute("href", "/projects/sample/research");
    fireEvent.click(screen.getByText(/Run details/));
    expect(screen.getByText(/124 input tokens · 8 output tokens/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Describe one task"), { target: { value: "another" } });
    expect(screen.queryByRole("link")).toBeNull();
    expect(client.start).not.toHaveBeenCalled();
});

it("reconciles an uncertain stop without repeating the command", async () => {
    client.latest.mockResolvedValueOnce(run).mockResolvedValue({ ...run, status: "completed", route: "none" });
    client.cancel.mockRejectedValue(new Error("untrusted detail"));
    render(<WorkflowAdvisor projectId="sample" />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop suggestion" }));
    expect(await screen.findByRole("alert")).not.toHaveTextContent("untrusted detail");
    fireEvent.click(screen.getByRole("button", { name: "Reload suggestion" }));
    await screen.findByText(/No matching workflow/);
    expect(screen.queryByRole("link")).toBeNull();
    expect(client.cancel).toHaveBeenCalledTimes(1);
});

it("shows the latest completed result after a lost start response without resending the task", async () => {
    client.latest.mockResolvedValueOnce(null).mockResolvedValue({ ...run, status: "completed", route: "notice" });
    client.start.mockRejectedValue(new Error("lost response"));
    render(<WorkflowAdvisor projectId="sample" />);
    fireEvent.change(await screen.findByLabelText("Describe one task"), { target: { value: "compare notice" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest workflow" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reload suggestion" }));
    expect(await screen.findByRole("link")).toHaveAttribute("href", "/projects/sample/drafts?intake=notice");
    expect(screen.getByLabelText("Describe one task")).toHaveValue("");
    expect(client.start).toHaveBeenCalledOnce();
});

it("polls the restored run by id and drops a late response after stopping", async () => {
    client.latest.mockResolvedValue(run);
    let resolveRead!: (value: unknown) => void;
    client.read.mockImplementation(() => new Promise(resolve => { resolveRead = resolve; }));
    client.cancel.mockResolvedValue({ ...run, status: "cancelled" });
    render(<WorkflowAdvisor projectId="sample" />);
    await vi.waitFor(() => expect(client.read).toHaveBeenCalledWith("one", expect.any(AbortSignal)), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Stop suggestion" }));
    await screen.findByText(/Stopped. No suggestion/);
    expect(client.read.mock.calls[0][1].aborted).toBe(true);
    resolveRead({ ...run, status: "completed", route: "notice" });
    await Promise.resolve();
    expect(screen.getByText(/Stopped. No suggestion/)).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
});
