import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { InboxFinding } from "./InboxFinding";

const client = vi.hoisted(() => ({ read: vi.fn(), api: vi.fn() }));
vi.mock("@/app/lib/northwritApi", () => ({ noticeRunApi: client.api.mockReturnValue(client) }));

const row = {
    id: "review", project_id: "matter", product_id: "draft", version_id: "version",
    agent: "contract", status: "review", matter: "Alder", pending: true,
    created_at: "2026-01-01", review_until: new Date(Date.now() + 1800000).toISOString(),
} as const;
const source = (days: number) => ({ days, excerpt: days + " days", source: { filename: "source", version_id: String(days) } });
const ready = {
    ...row, current_scope: true, expired: false, revision: 3, checkpoint: "checkpoint", report: "private report",
    finding: { original: source(30), amendment: source(47), excess_days: 2,
        rule: { ceiling_days: 45, criteria: "Maximum notice", name: "Notice", playbook_name: "Policy" } },
};

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

it("reads the exact private revision and separates the increase from the excess", async () => {
    client.read.mockResolvedValueOnce(ready);
    render(<InboxFinding row={row} />);
    expect(await screen.findByText(/increases the notice period by 17 days/)).toBeVisible();
    expect(screen.getByText("2 days over the playbook limit")).toBeVisible();
    expect(client.api).toHaveBeenCalledWith("matter", "draft", "version");
    expect(client.read).toHaveBeenCalledWith("review", expect.any(AbortSignal));
    expect(screen.queryByText(ready.report)).toBeNull();
});

it.each([{ current_scope: false }, { expired: true }, { id: "another" }, { status: "completed" },
    { checkpoint: null }, { finding: null }, { review_until: null }])("withholds invalid evidence %o", async change => {
    client.read.mockResolvedValueOnce({ ...ready, ...change });
    render(<InboxFinding row={row} />);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText("Maximum notice")).toBeNull();
    expect(screen.queryByText(/17 days/)).toBeNull();
});

it("ignores an old read and recovers after access is rechecked", async () => {
    let resolve!: (value: typeof ready) => void;
    client.read.mockReturnValueOnce(new Promise(done => { resolve = done; }))
        .mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(ready);
    const view = render(<InboxFinding row={row} />);
    view.rerender(<InboxFinding row={{ ...row }} />);
    expect(await screen.findByRole("alert")).toBeVisible();
    await act(async () => resolve(ready));
    expect(screen.queryByText(/17 days/)).toBeNull();
    fireEvent.click(screen.getByText("Retry evidence"));
    expect(await screen.findByText(/17 days/)).toBeVisible();
});

it("clears the passage when the earlier deadline elapses", async () => {
    vi.useFakeTimers();
    client.read.mockResolvedValueOnce({ ...ready, review_until: new Date(Date.now() + 2000).toISOString() });
    render(<InboxFinding row={row} />);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(/17 days/)).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(screen.queryByText("Maximum notice")).toBeNull();
    expect(screen.getByRole("alert")).toBeVisible();
});

it("checks for withdrawn access before showing any passage", async () => {
    client.read.mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, current_scope: false });
    const { container } = render(<InboxFinding row={row} />);
    await screen.findByText(/17 days/);
    const panel = container.querySelector("dialog")!;
    panel.showModal = () => { panel.open = true; };
    panel.close = () => { panel.open = false; };
    fireEvent.click(screen.getByText("Inspect passages"));
    expect(screen.queryByText("Maximum notice")).toBeNull();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(panel.open).toBe(false);
    expect(screen.queryByText(/17 days/)).toBeNull();
    expect(client.read).toHaveBeenCalledTimes(2);
});
