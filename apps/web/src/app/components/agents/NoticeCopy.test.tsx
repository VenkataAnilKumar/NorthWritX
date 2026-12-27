import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryRun } from "@northwrit/contracts";
import { NoticeCopy } from "./NoticeCopy";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/northwritApi", () => ({ noticeRunApi: () => ({ read }) }));

const change = vi.fn();
const preset = { id: "preset", revision: 3, name: "Supplier", minimum_days: 2 };
const source: LibraryRun = {
    id: "new", project_id: "p1", product_id: "draft", version_id: "v1", matter: "Alder",
    agent: "contract", status: "review", pending: true, created_at: "2026-01-01", review_until: "2026-01-02",
};
const saved = { ...source, project_id: "p2", id: "saved", matter: "Cedar", status: "completed", pending: false };
const finding = {
    original: { days: 30, source: { version_id: "a", filename: "Original" }, excerpt: "Original clause" },
    amendment: { days: 47, source: { version_id: "b", filename: "Amendment" }, excerpt: "Amended clause" },
    rule: { ceiling_days: 45, criteria: "Ceiling" }, excess_days: 2,
};
function currentReview() {
    return { ...source, checkpoint: "a".repeat(64), current_scope: true, expired: false,
        review_until: new Date(Date.now() + 5000).toISOString(), finding };
}
const choose = (value: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value } });
const copy = () => screen.getByRole("button", { name: "Copy to Matter draft" });
beforeEach(() => {
    vi.resetAllMocks();
    render(<NoticeCopy sources={[source, saved]} preset={preset} busy={false} change={change} />);
});
afterEach(() => { vi.useRealTimers(); });

it("ignores a late private response after switching to a completed review in another Matter", async () => {
    let resolve!: (review: ReturnType<typeof currentReview>) => void;
    read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    choose("new");
    expect(copy()).toBeDisabled();
    choose("saved");
    expect(read.mock.calls[0][1].aborted).toBe(true);
    await act(async () => resolve(currentReview()));
    expect(screen.queryByText("Original clause")).toBeNull();
    fireEvent.click(copy());
    expect(change).toHaveBeenCalledExactlyOnceWith({ action: "copy", revision: 3, preset_id: "preset", source_run: "saved" });
});

it("withdraws evidence and disables copying when the private decision expires", async () => {
    vi.useFakeTimers();
    read.mockResolvedValueOnce(currentReview());
    await act(async () => { choose("new"); });
    expect(screen.getByText("Amended clause")).toBeVisible();
    expect(copy()).toBeEnabled();
    act(() => { vi.advanceTimersByTime(5001); });
    expect(screen.queryByText("Amended clause")).toBeNull();
    expect(copy()).toBeDisabled();
    expect(change).not.toHaveBeenCalled();
});

it.each([{ current_scope: false }, { id: "wrong" }, { checkpoint: null }, { expired: true }, { status: "cancelled" }])(
    "blocks a changed review %j without presenting its evidence", async patch => {
        read.mockResolvedValueOnce({ ...currentReview(), ...patch });
        choose("new");
        expect(await screen.findByRole("alert")).toBeVisible();
        expect(copy()).toBeDisabled();
        expect(screen.queryByText("Original clause")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Cancel copy" }));
        expect(screen.getByRole("combobox")).toHaveValue("");
        expect(change).not.toHaveBeenCalled();
    },
);
