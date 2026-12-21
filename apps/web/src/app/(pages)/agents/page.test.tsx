import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import AgentWorkspacePage from "./page";

const mocks = vi.hoisted(() => ({ list: vi.fn(), workspace: vi.fn(), retry: vi.fn(), more: vi.fn() }));
vi.mock("@/app/hooks/usePaginatedProjects", () => ({ usePaginatedProjects: mocks.list }));
vi.mock("@/app/contexts/WorkspaceContext", () => ({ useWorkspaceParam: mocks.workspace }));
vi.mock("@/app/components/shared/PageHeader", () => ({ PageHeader: ({ children }: { children: React.ReactNode }) => children }));
const projects = [{ id: "a", name: "Purchase", access_role: "editor" }, { id: "b", name: "Dispute", access_role: "viewer" }];
beforeEach(() => {
    vi.resetAllMocks();
    mocks.workspace.mockReturnValue("firm");
    mocks.list.mockReturnValue({ projects, hasMore: true, loadMore: mocks.more });
});

it("opens only the chosen Matter and withholds agent actions from viewers", () => {
    render(<AgentWorkspacePage />);
    expect(screen.getByRole("heading", { name: "Agents", level: 1 })).toBeVisible();
    const editor = within(screen.getByRole("region", { name: "Purchase" }));
    const viewer = within(screen.getByRole("region", { name: "Dispute" }));
    for (const [name, query] of [["My Agents", "?view=catalog"], ["Runs", ""], ["Skills", "?view=skills"],
        ["Build Agent", "?view=builder"], ["Approvals", "?view=approvals"]]) {
        expect(editor.getByRole("link", { name })).toHaveAttribute("href", "/projects/a/agents" + query);
    }
    expect(viewer.getByRole("link")).toHaveAttribute("href", "/projects/b");
    fireEvent.click(screen.getByRole("button", { name: "More matters" }));
    expect(mocks.more).toHaveBeenCalledOnce();
});

it("clears previous results on search and workspace changes and offers recovery", async () => {
    const view = render(<AgentWorkspacePage />);
    mocks.list.mockReturnValue({ projects: [] });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "absent" } });
    expect(screen.queryByText("Purchase")).not.toBeInTheDocument();
    expect(await screen.findByText("No matching matters.")).toBeVisible();
    mocks.workspace.mockReturnValue("another");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByText("Open Matters")).toHaveAttribute("href", "/projects");
    mocks.list.mockReturnValue({ projects, error: new Error("offline"), retry: mocks.retry });
    view.rerender(<AgentWorkspacePage />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.retry).toHaveBeenCalledOnce();
    expect(screen.queryByText("Purchase")).not.toBeInTheDocument();
});
