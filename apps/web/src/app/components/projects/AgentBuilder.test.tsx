import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AgentBuilder } from "./AgentBuilder";

const { list, decide, push } = vi.hoisted(() => ({ list: vi.fn(), decide: vi.fn(), push: vi.fn() }));
vi.mock("@/app/lib/northwritApi", () => ({ privateAgentApi: () => ({ list, decide }) }));
vi.mock("@/app/lib/userFacingError", () => ({ userFacingApiError: () => "Check the saved review." }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const row = { source_run: "original", product_id: "product", version_id: "v", created_at: "2026-12-21",
    task: "Supplier notice", minimum_days: 2, revision: 3, state: "active" };
beforeEach(() => { list.mockReset(); decide.mockReset(); push.mockReset(); });

it("offers a starting point when no review has been completed and never substitutes another source", async () => {
    list.mockResolvedValueOnce([]).mockResolvedValueOnce([row]);
    const view = render(<AgentBuilder projectId="p" />);
    expect(await screen.findByRole("link", { name: "Start Contract Review" })).toHaveAttribute("href", "/projects/p/drafts?intake=notice");
    view.unmount();
    render(<AgentBuilder projectId="p" sourceId="missing" />);
    expect(await screen.findByText("Review unavailable")).toBeVisible();
    expect(decide).not.toHaveBeenCalled();
});

it("links to active setups only and never starts a run from the catalog", async () => {
    list.mockResolvedValue([row, { ...row, source_run: "other", state: "tested" }]);
    render(<AgentBuilder projectId="p" catalog />);
    expect(await screen.findByRole("link")).toHaveAttribute("href", "/projects/p/agents?view=builder&source=original");
    expect(decide).not.toHaveBeenCalled();
});

it("requires a new successful test after editing and disables a failed threshold", async () => {
    list.mockResolvedValue([row]);
    const edited = { ...row, minimum_days: 3, revision: 4, state: "draft" };
    decide.mockResolvedValueOnce(edited).mockResolvedValueOnce({ ...edited, state: "failed", sample: {
        amendment: { days: 47, excerpt: "47 days", source: { version_id: "amended", filename: "amendment" } },
        original: { days: 30, excerpt: "30 days", source: { version_id: "original", filename: "agreement" } },
        rule: { ceiling_days: 45, criteria: "Limit" }, excess_days: 2,
    } });
    render(<AgentBuilder projectId="p" />);
    const days = await screen.findByLabelText("Minimum days above the ceiling");
    fireEvent.change(days, { target: { value: "-1" } });
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    fireEvent.change(days, { target: { value: "3" } });
    expect(screen.getByRole("button", { name: "Run privately" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    fireEvent.click(await screen.findByRole("button", { name: "Test setup" }));
    expect(await screen.findByText(/Below the minimum/)).toBeVisible();
    expect(screen.getByText(/2 days over/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Enable for me" })).toBeDisabled();
    expect(decide).toHaveBeenLastCalledWith({ action: "test", source_run: "original", revision: 4 });
});

it("retries an uncertain launch with the original request and opens its private report", async () => {
    list.mockResolvedValue([row]);
    decide.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ...row, run_id: "next" });
    render(<AgentBuilder projectId="p" />);
    const launch = await screen.findByRole("button", { name: "Run privately" });
    fireEvent.click(launch);
    expect(await screen.findByRole("alert")).toBeVisible();
    fireEvent.click(launch);
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/projects/p/agents?notice=next&product=product&version=v"));
    expect(decide.mock.calls[0]).toEqual(decide.mock.calls[1]);
});
