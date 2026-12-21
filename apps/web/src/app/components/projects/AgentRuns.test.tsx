import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AgentRuns } from "./AgentRuns";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/northwritApi", () => ({ listMatterAgentRuns: list }));
vi.mock("@/app/lib/userFacingError", () => ({ userFacingApiError: () => "Unavailable" }));
vi.mock("./MemoAgent", () => ({ memoEvents: { assessed: "CiteCheck recorded" } }));

const run = { created_at: "2026-12-21", status: "review", revision: 1 };
const items = [
    { ...run, id: "first", agent: "memo", phase: "approval", last_event: "assessed" },
    { ...run, id: "second", agent: "contract", product_id: "draft", version_id: "revision" },
];
beforeEach(() => { list.mockReset(); });

it("opens exact run identities without a decision or a new job", async () => {
    list.mockResolvedValue({ items, next: null });
    render(<AgentRuns projectId="matter" approvals />);
    expect(await screen.findByRole("link", { name: /Review memo/ })).toHaveAttribute("href", "/projects/matter/agents?run=first");
    expect(screen.getByRole("link", { name: /Review sharing/ })).toHaveAttribute("href",
        "/projects/matter/agents?notice=second&product=draft&version=revision");
    expect(list).toHaveBeenCalledWith("matter", "approvals", null, expect.any(AbortSignal));
    expect(list).toHaveBeenCalledTimes(1);
});

it("clears previous rows on error and refreshes from the newest page", async () => {
    list.mockResolvedValueOnce({ items, next: "second" }).mockRejectedValueOnce(new Error("revoked"))
        .mockResolvedValueOnce({ items: [], next: null });
    render(<AgentRuns projectId="matter" approvals={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Older runs" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unavailable");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith("matter", "runs", "second", expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Latest runs" }));
    expect(await screen.findByText(/No runs here/)).toBeVisible();
    expect(list).toHaveBeenLastCalledWith("matter", "runs", null, expect.any(AbortSignal));
});
