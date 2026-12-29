import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { AgentLibrary, LibraryRun } from "@northwrit/contracts";
import { beforeEach, expect, it, vi } from "vitest";
import { AgentInbox } from "./AgentInbox";

const mock = vi.hoisted(() => ({ read: vi.fn(), api: vi.fn() }));
vi.mock("@/app/lib/northwritApi", () => ({ noticeRunApi: mock.api }));

const row: LibraryRun = {
    id: "one", project_id: "project", product_id: "draft", version_id: "v1",
    created_at: "2026-12-28T01:00:00Z", review_until: "2099-01-01", status: "review",
    matter: "Alder", agent: "contract", pending: true,
};
const other = { ...row, id: "two", matter: "Beacon", project_id: "other", version_id: "v2" };
const history = ["completed", "cancelled", "failed", "running", "queued"].map(status => ({
    ...row, status, id: status, matter: "Matter " + status, pending: false, review_until: null,
}));
const data: AgentLibrary = {
    pending: [row, other], pending_count: 2, recent: [other, ...history],
    versions: [], installed: [], sources: [], memo_project: null, copied_to: null,
};
const refresh = vi.fn();
beforeEach(() => {
    vi.resetAllMocks();
    mock.api.mockReturnValue(mock);
    mock.read.mockImplementation(() => new Promise(() => {}));
});

it("groups visible tasks once, opens only selected reviews and retains the originating filter and focus", () => {
    render(<AgentInbox data={data} refresh={refresh} failed={false} />);
    expect(mock.read).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByText("View finding")[0]);
    const sidebar = within(screen.getByRole("navigation", { name: "Review tasks" }));
    expect(sidebar.getAllByRole("button", { name: /Contract Review/ }).map(el => el.firstChild?.textContent)).toEqual([
        "Alder", "Beacon", "Matter queued", "Matter running", "Matter failed", "Matter completed", "Matter cancelled",
    ]);
    expect(mock.api).toHaveBeenCalledWith("project", "draft", "v1");
    const first = mock.read.mock.calls[0][1];
    fireEvent.click(sidebar.getByText("Beacon"));
    expect(first.aborted).toBe(true);
    expect(mock.api).toHaveBeenLastCalledWith("other", "draft", "v2");
    expect(screen.getByRole("heading", { name: /Beacon/ })).toHaveFocus();
    expect(sidebar.getByRole("button", { name: /Beacon/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("link", { name: "Review decision" })).toHaveAttribute("href",
        "/projects/other/agents?notice=two&product=draft&version=v2");
    fireEvent.click(sidebar.getByText("Matter completed"));
    expect(screen.getByRole("link", { name: "Open run" })).toHaveAttribute("href",
        "/projects/project/agents?notice=completed&product=draft&version=v1");
    expect(mock.read).toHaveBeenCalledTimes(2);
    fireEvent.click(sidebar.getByRole("button", { name: "Return to inbox list" }));
    expect(screen.getAllByText("View finding")[0]).toHaveFocus();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Beacon" } });
    fireEvent.click(screen.getByText("View finding"));
    expect(screen.queryByText("Alder")).toBeNull();
    fireEvent.click(screen.getByText("Back to Agent Inbox"));
    expect(screen.getByRole("searchbox")).toHaveValue("Beacon");
    expect(screen.getByText("View finding")).toHaveFocus();
});

it("drops the entire review and aborts its read on library access loss", async () => {
    let finish!: (value: unknown) => void;
    mock.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const view = render(<AgentInbox data={data} refresh={refresh} failed={false} />);
    fireEvent.click(screen.getAllByText("View finding")[0]);
    view.rerender(<AgentInbox refresh={refresh} failed />);
    expect(mock.read.mock.calls[0][1].aborted).toBe(true);
    await act(async () => finish({ ...row, current_scope: true, report: "restricted" }));
    expect(screen.queryByRole("navigation", { name: "Review tasks" })).toBeNull();
    expect(screen.queryByText(/Alder|Beacon|restricted/)).toBeNull();
});
