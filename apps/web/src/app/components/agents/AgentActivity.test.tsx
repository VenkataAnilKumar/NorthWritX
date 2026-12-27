import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AgentActivityButton } from "./AgentActivity";

const mocks = vi.hoisted(() => ({ scope: vi.fn(), read: vi.fn() }));
vi.mock("@/app/contexts/WorkspaceContext", () => ({ useWorkspace: mocks.scope }));
vi.mock("@/app/lib/northwritApi", () => ({ loadAgentLibrary: mocks.read }));
vi.mock("@/app/lib/userFacingError", () => ({ userFacingApiError: () => "Unable to load activity" }));

const run = {
    id: "review", project_id: "project", product_id: "draft", version_id: "revision",
    status: "review", matter: "Supplier", agent: "contract", pending: true,
    created_at: "2026-01-01T10:00:00Z", review_until: "2099-01-01T10:00:00Z",
};
const results = { pending_count: 1, recent: [run], pending: [run] };
const empty = { pending_count: 0, recent: [], pending: [] };
const open = () => fireEvent.click(screen.getByRole("button", { name: "Agent activity" }));

beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockReturnValue({ workspaceId: "firm", accountId: "lawyer" });
});

it("reads only on demand and resolves both views to the same private review", async () => {
    mocks.read.mockResolvedValue(results);
    render(<AgentActivityButton />);
    expect(mocks.read).not.toHaveBeenCalled();
    open();
    const panel = within(await screen.findByRole("dialog", { name: "Agent activity" }));
    const href = "/projects/project/agents?notice=review&product=draft&version=revision";
    expect(await panel.findByRole("link", { name: /Supplier/ })).toHaveAttribute("href", href);
    fireEvent.click(panel.getByRole("button", { name: "Approvals" }));
    expect(panel.getByRole("link", { name: /Review decision/ })).toHaveAttribute("href", href);
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith("firm", expect.any(AbortSignal));
});

it.each([
    { workspaceId: "another", accountId: "lawyer" },
    { workspaceId: "firm", accountId: "another" },
])("closes and aborts a late private response when identity changes", async scope => {
    const late = Promise.withResolvers<typeof results>();
    mocks.read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(empty);
    const view = render(<AgentActivityButton />);
    open();
    const signal = mocks.read.mock.calls[0][1];
    mocks.scope.mockReturnValue(scope);
    view.rerender(<AgentActivityButton />);
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    await screen.findByText("No runs in this workspace yet.");
    await act(async () => late.resolve(results));
    expect(screen.queryByRole("link", { name: /Supplier/ })).toBeNull();
    expect(mocks.read).toHaveBeenLastCalledWith(scope.workspaceId, expect.any(AbortSignal));
});

it("drops stale rows on reconnect failure and retries without showing a withdrawn approval", async () => {
    mocks.read.mockResolvedValueOnce(results).mockRejectedValueOnce(new Error("private details")).mockResolvedValueOnce(empty);
    render(<AgentActivityButton />);
    open();
    await screen.findByRole("link", { name: /Supplier/ });
    fireEvent.click(screen.getByRole("button", { name: "Approvals" }));
    fireEvent(window, new Event("online"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load activity");
    expect(screen.queryByRole("link", { name: /Supplier/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No decisions waiting for you.")).toBeVisible();
});

it("does not offer private activity without a selected workspace", () => {
    mocks.scope.mockReturnValue({ workspaceId: null });
    render(<AgentActivityButton />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
});

it("refreshes on tab return and stops listening when the reviewer closes the dialog", async () => {
    mocks.read.mockResolvedValueOnce(results).mockResolvedValueOnce(empty);
    render(<AgentActivityButton />);
    open();
    await screen.findByRole("link", { name: /Supplier/ });
    const visibility = vi.spyOn(document, "visibilityState", "get");
    try {
        visibility.mockReturnValue("hidden");
        fireEvent(document, new Event("visibilitychange"));
        expect(mocks.read).toHaveBeenCalledTimes(1);
        visibility.mockReturnValue("visible");
        fireEvent(document, new Event("visibilitychange"));
        await screen.findByText("No runs in this workspace yet.");
        fireEvent.keyDown(window, { key: "Escape" });
        expect(screen.queryByRole("dialog")).toBeNull();
        fireEvent(document, new Event("visibilitychange"));
        fireEvent(window, new Event("online"));
        expect(mocks.read).toHaveBeenCalledTimes(2);
    } finally {
        visibility.mockRestore();
    }
});

it("updates active reviews in place and cancels the next read on close", async () => {
    const late = Promise.withResolvers<typeof empty>();
    const active = (status: string) => ({ ...empty, recent: [{ ...run, status, pending: false }] });
    mocks.read.mockResolvedValueOnce(active("queued")).mockResolvedValueOnce(active("running")).mockReturnValueOnce(late.promise);
    vi.useFakeTimers();
    try {
        render(<AgentActivityButton />);
        await act(async () => { open(); });
        const link = screen.getByRole("link", { name: /Waiting to prepare/ });
        link.focus();
        await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
        expect(link).toHaveTextContent("Checking evidence");
        expect(link).toHaveFocus();
        await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
        const signal = mocks.read.mock.calls[2][1];
        fireEvent.keyDown(window, { key: "Escape" });
        expect(signal.aborted).toBe(true);
        await act(async () => late.resolve(empty));
        expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
        vi.useRealTimers();
    }
});
