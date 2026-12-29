import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FilingReport, ReportFiling, ReportFilings as Filings } from "@northwrit/contracts";
import { DriveApp } from "./DriveApp";
import { ReportFilings } from "./ReportFilings";

const mocks = vi.hoisted(() => ({ load: vi.fn(), change: vi.fn(), folders: vi.fn() }));
vi.mock("@/app/lib/northwritApi", () => ({ loadReportFilings: mocks.load, changeReportFiling: mocks.change, loadFilingFolders: mocks.folders }));
vi.mock("@/app/lib/userFacingError", () => ({ userFacingApiError: (_: unknown, fallback: string) => fallback }));

const sha = "a".repeat(64);
const filing: ReportFiling = { id: "f", state: "review", reason: null, checkpoint: "c".repeat(64), expires_at: "2026-12-29T12:15:00Z", file_sha256: sha, size: 9000,
    destination: { account: "reviewer@example.test", filename: "Report - approved r2.docx", folder: { id: "x", name: "Client file", people: ["client@example.test (can view)"], is_new: false } },
    checking: false, resend: false, receipt: null, events: [{ at: "2026-12-29T12:00:00Z", event: "prepared" }] };
const report: FilingReport = { version_id: "v", product_id: "w", project_id: "p", title: "Notice report", revision: 2, matter: "Supply", approval_id: "e",
    approved_at: "2026-12-29T11:00:00Z", ready: true, filing: null, filed_by_other: false };
const base: Filings = { policy: { enabled: true, revision: 1, can_manage: false, changed_at: null, changed_by: null },
    connection: { state: "ready", account: "reviewer@example.test" }, reports: [report] };
const state = (change: Partial<ReportFiling>): Filings => ({ ...base, reports: [{ ...report, filing: { ...filing, ...change } }] });
const button = (name: string | RegExp) => screen.queryByRole("button", { name });

beforeEach(() => {
    vi.resetAllMocks();
    mocks.load.mockResolvedValue(base);
    mocks.folders.mockResolvedValue({ account: "reviewer@example.test", more: false, folders: [
        { id: "x", name: "Client file", people: ["client@example.test (can view)"] }, { id: "y", name: "Public", people: [], unavailable: "link" }] });
});
afterEach(() => vi.useRealTimers());

it("asks for a folder, shows exactly what would be sent and files only after approval", async () => {
    render(<ReportFilings workspace="firm" />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder for Notice report" }));
    expect(await screen.findByRole("radio", { name: /^Public Open to anyone with the link/ })).toBeDisabled();
    expect(button("Review filing")).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /^Client file Who can open files here: You, client@example.test/ }));
    mocks.change.mockResolvedValue(state({}));
    fireEvent.click(button("Review filing")!);
    const review = within(await screen.findByRole("article", { name: "File Notice report?" }));
    expect(mocks.change).toHaveBeenLastCalledWith("firm", { action: "prepare", version_id: "v", approval_id: "e", folder: { id: "x" } });
    for (const text of ["Report - approved r2.docx", "reviewer@example.test", "Client file", "You, client@example.test (can view)", sha])
        expect(review.getByText(text)).toBeVisible();
    mocks.change.mockResolvedValue(state({ state: "filed", receipt: { file_id: "d", sha256: sha, url: "https://drive.google.com/file/d/d/view", at: "2026-12-29T12:01:00Z" } }));
    // Nothing is chosen for the reviewer.
    expect(review.getByRole("button", { name: "Submit" })).toBeDisabled();
    fireEvent.click(review.getByRole("radio", { name: "Approve and file in Client file" }));
    expect(mocks.change).toHaveBeenCalledTimes(1);
    fireEvent.click(review.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("link", { name: "Open in Google Drive" })).toHaveAttribute("href", "https://drive.google.com/file/d/d/view");
    expect(mocks.change).toHaveBeenLastCalledWith("firm", { action: "approve", filing_id: "f", checkpoint: filing.checkpoint });
    expect(button("Choose a folder for Notice report")).toBeNull();
});

it("offers a new folder by name", async () => {
    render(<ReportFilings workspace="firm" />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder for Notice report" }));
    fireEvent.click(await screen.findByRole("button", { name: "New folder" }));
    fireEvent.change(screen.getByRole("textbox", { name: "New folder name" }), { target: { value: " Closing set " } });
    fireEvent.click(button("Use this name")!);
    expect(screen.getByRole("radio", { name: /^Closing set New folder in My Drive/ })).toBeChecked();
    mocks.change.mockResolvedValue(base);
    fireEvent.click(button("Review filing")!);
    await waitFor(() => expect(mocks.change).toHaveBeenCalledWith("firm", expect.objectContaining({ folder: { name: "Closing set" } })));
});

it.each([
    ["an unknown outcome", { state: "partial", reason: "unknown" }, /may or may not be there/, true, false],
    ["a missing copy", { state: "partial", reason: "missing" }, /has no copy/, true, true],
    ["another connection", { state: "partial", reason: "connection_changed" }, /Reconnect reviewer@example.test/, true, false],
    ["a refusal", { state: "blocked", reason: "rejected" }, /Google Drive refused the file/, false, false],
    ["a changed folder", { state: "blocked", reason: "folder_changed" }, /after you approved/, false, false],
] as const)("explains %s and offers only a safe next step", async (_name, change, text, check, resend) => {
    mocks.load.mockResolvedValue(state(change));
    render(<ReportFilings workspace="firm" />);
    expect(await screen.findByText(text)).toBeVisible();
    expect(!!button("Check Google Drive")).toBe(check);
    expect(!!button("Review and send again")).toBe(resend);
    // A new filing could make a second copy while the first is uncertain.
    expect(!!button("Choose a folder for Notice report")).toBe(change.state === "blocked");
    expect(button("Submit")).toBeNull();
});

it("follows a filing until it settles and keeps a refused decision on screen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.load.mockResolvedValue(state({ state: "dispatching" }));
    render(<ReportFilings workspace="firm" />);
    expect(await screen.findByText("Filing to Google Drive…")).toBeVisible();
    mocks.load.mockResolvedValue(state({ state: "partial", reason: "unknown" }));
    await act(() => vi.advanceTimersByTimeAsync(4100));
    mocks.change.mockRejectedValue(new Error("conflict"));
    fireEvent.click(await screen.findByRole("button", { name: "Check Google Drive" }));
    const alert = await screen.findByRole("alert");
    // The refused decision reloads the list once.
    await act(() => vi.advanceTimersByTimeAsync(100));
    const calls = mocks.load.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(9000));
    // Settled, so it no longer asks the server.
    expect(mocks.load.mock.calls.length).toBe(calls);
    expect(alert).toHaveTextContent("Could not confirm the change.");
});

it("sends people to the right place when the app is off or not connected, without reading folders", async () => {
    mocks.load.mockResolvedValue({ ...base, policy: { ...base.policy, enabled: false } });
    const view = render(<ReportFilings workspace="firm" />);
    expect(await screen.findByRole("link", { name: "LexHub" })).toHaveAttribute("href", "/lexhub?view=apps&item=google-drive-filing%401");
    expect(button("Choose a folder for Notice report")).toBeNull();
    view.unmount();
    mocks.load.mockResolvedValue({ ...base, connection: { state: "disconnected", account: null },
        reports: [{ ...report, ready: false }, { ...report, version_id: "o", title: "Other report", filed_by_other: true }] });
    render(<ReportFilings workspace="firm" />);
    expect(await screen.findByRole("link", { name: "Settings → Connectors" })).toHaveAttribute("href", "/settings/connectors");
    expect(screen.getByRole("link", { name: "Open the Matter’s drafts" })).toHaveAttribute("href", "/projects/p/drafts");
    expect(screen.getByText(/Another reviewer is filing/)).toBeVisible();
    expect(mocks.folders).not.toHaveBeenCalled();
});

it("lets only an administrator turn the app on, and shows the reader's own connection", async () => {
    const app = (view: "apps" | "connected", listing: string | null = null) => <DriveApp view={view} listing={listing} workspace="firm" headingRef={{ current: null }} />;
    const off = { ...base, policy: { ...base.policy, enabled: false } };
    mocks.load.mockResolvedValue(off);
    const view = render(app("apps", "google-drive-filing@1"));
    expect(await screen.findByText(/Only an administrator can change this/)).toBeVisible();
    expect(button("Needs approval")).toBeDisabled();
    expect(button("Off")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("link", { name: "File a report" })).toBeNull();
    view.unmount();
    mocks.load.mockResolvedValue({ ...off, policy: { ...off.policy, can_manage: true } });
    mocks.change.mockResolvedValue({ ...base, policy: { ...base.policy, can_manage: true } });
    const admin = render(app("apps", "google-drive-filing@1"));
    fireEvent.click(await screen.findByRole("button", { name: "Needs approval" }));
    expect(await screen.findByRole("link", { name: "File a report" })).toHaveAttribute("href", "/agents?view=approvals");
    expect(mocks.change).toHaveBeenCalledWith("firm", { action: "policy", enabled: true, revision: 1 });
    admin.rerender(app("connected"));
    expect(screen.getByText("reviewer@example.test")).toBeVisible();
    expect(screen.getByRole("link", { name: "Manage Google Drive" })).toHaveAttribute("href", "/settings/connectors");
    admin.rerender(app("apps", "other"));
    expect(screen.getByText("This app isn’t available")).toBeVisible();
});
