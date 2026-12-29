import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NorthWritApiError } from "@/app/lib/northwritApi";
import LexHubPage from "../lexhub/page";
import AgentsPage from "./page";
import { useNavPanelContent } from "@/app/components/agents/lobehub/NavPanel/registry";

const mocks = vi.hoisted(() => ({ params: new URLSearchParams(), read: vi.fn(), write: vi.fn(), push: vi.fn(), list: vi.fn(), workspace: vi.fn(), account: vi.fn(), retry: vi.fn(), more: vi.fn(), schedules: vi.fn(), schedule: vi.fn(), filings: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }), useSearchParams: () => mocks.params }));
vi.mock("@/app/lib/northwritApi", () => ({
    loadAgentLibrary: mocks.read, changeAgentLibrary: mocks.write, loadNoticeSchedules: mocks.schedules, changeNoticeSchedule: mocks.schedule, loadReportFilings: mocks.filings,
    NorthWritApiError: class extends Error {
        status: number;
        code?: string;
        constructor({ status, code }: { status: number; code?: string }) { super(); this.status = status; this.code = code; }
    },
}));
vi.mock("@/app/lib/userFacingError", () => ({ userFacingApiError: () => "Workspace unavailable" }));
vi.mock("@/app/hooks/usePaginatedProjects", () => ({ usePaginatedProjects: mocks.list }));
vi.mock("@/app/contexts/WorkspaceContext", () => ({ useWorkspace: () => ({ workspaceId: mocks.workspace(), accountId: mocks.account() }) }));
vi.mock("@/app/contexts/UserProfileContext", () => ({ useUserProfile: () => ({ profile: { displayName: "Avery" } }) }));
// Stands in for the main sidebar, which shows the menu the page provides.
function PanelHost() {
    return <aside>{useNavPanelContent()?.node}</aside>;
}
const AgentWorkspacePage = () => <><PanelHost /><AgentsPage /></>;
const projects = [{ id: "a", name: "Purchase", access_role: "editor" }, { id: "b", name: "Dispute", access_role: "viewer" }];
const empty = { recent: [], pending: [], pending_count: 0, sources: [], installed: [], versions: [], memo_project: null };
const installed = { ...empty, installed: ["contract-notice@1"] };
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "0");
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "0");
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_APPS", "0");
    vi.resetAllMocks();
    mocks.params = new URLSearchParams();
    mocks.read.mockResolvedValue(empty);
    mocks.schedules.mockResolvedValue({ schedules: [], setups: [] });
    mocks.workspace.mockReturnValue("firm");
    mocks.list.mockReturnValue({ projects, hasMore: true, loadMore: mocks.more });
});

it("opens only the chosen Matter and withholds agent actions from viewers", async () => {
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("region", { name: "Workspace overview" })).toBeVisible();
    expect(screen.getByText("NorthWrit")).toBeVisible();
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
    vi.useFakeTimers();
    try {
        fireEvent.change(screen.getByRole("searchbox"), { target: { value: "absent" } });
        expect(screen.queryByText("Purchase")).not.toBeInTheDocument();
        expect(screen.getByText("Loading matters…")).toBeVisible();
        act(() => { vi.advanceTimersByTime(250); });
        expect(screen.getByText("No matching matters.")).toBeVisible();
    } finally {
        vi.useRealTimers();
    }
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

it("lets a lawyer inspect synthetic clauses before installation without accessing a Matter", async () => {
    render(<LexHubPage />);
    const preview = within(await screen.findByRole("region", { name: "Notice comparison example" }));
    expect(preview.getByText(/Synthetic example/)).toBeVisible();
    expect(preview.getByRole("heading")).toHaveTextContent("Notice exceeds the limit by 2 days");
    expect(preview.getByText(/adds 17 days/)).toBeVisible();
    for (const [source, term] of [["Agreement §8.2", "30 days"], ["Amendment §2", "47 days"], ["Playbook · Notice limit", "45 days"]]) {
        const label = preview.getByText(source);
        fireEvent.click(label);
        const passage = label.closest("details")!.querySelector("blockquote")!;
        expect(passage).toBeVisible();
        expect(passage.querySelector("mark")).toHaveTextContent(term);
        fireEvent.click(label);
        expect(passage).not.toBeVisible();
    }
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Ontario" } });
    expect(screen.getByText(/No matching agents/)).toBeVisible();
    expect(screen.queryByText(/Synthetic example/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("Agreement §8.2")).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
});

it("keeps the comparison with the notice skill and out of the eligible memo", async () => {
    mocks.params.set("view", "resources");
    mocks.read.mockResolvedValue({ ...empty, memo_project: "pilot" });
    render(<AgentWorkspacePage />);
    expect(await screen.findByText("Notice period comparison")).toBeVisible();
    expect(screen.getByRole("link", { name: "Choose a Matter" })).toHaveAttribute("href", "/agents?view=overview&start=contract");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Ontario" } });
    expect(screen.getByText("Ontario email formation")).toBeVisible();
    expect(screen.queryByText("Agreement §8.2")).toBeNull();
    expect(screen.getByRole("link", { name: "Open Research Memo" })).toHaveAttribute("href", "/projects/pilot/agents?starter=memo");
});

it("installs an eligible starter without running it and never lists a restricted memo", async () => {
    mocks.write.mockResolvedValue(installed);
    render(<LexHubPage />);
    const add = await screen.findByRole("button", { name: "Add to My Agents · Contract Review" });
    expect(screen.queryByText("Research Memo")).toBeNull();
    fireEvent.click(add);
    expect(await screen.findByRole("link", { name: "Open My Agents" })).toHaveAttribute("href", "/agents?view=mine");
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith("firm", { action: "install", resource: "contract-notice@1" });
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.write).toHaveBeenCalledOnce();
});

it("uses the permitted memo Matter and opens only the relevant run", async () => {
    mocks.params.set("view", "mine");
    mocks.read.mockResolvedValue({ ...empty, memo_project: "pilot", installed: ["research-ai@1"],
        pending_count: 1, pending: [{ id: "m", status: "review", created_at: "2026-12-24", agent: "memo", project_id: "pilot", matter: "Example", pending: true }] });
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByText("Open Research Memo")).toHaveAttribute("href", "/projects/pilot/agents?starter=memo");
    expect(screen.getByRole("link", { name: "Approvals" })).toHaveAccessibleDescription("1 pending");
    mocks.params.set("view", "approvals");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("link", { name: /Review decision/ })).toHaveAttribute("href", "/projects/pilot/agents?run=m");
});

it("keeps the directory usable on library failure and retries without stale data", async () => {
    mocks.read.mockRejectedValueOnce(new Error("offline"));
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("region", { name: "Purchase" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Your workspace")).toBeVisible();
});

const builderDraft = {
    id: "tested", name: "Supplier", minimum_days: 1,
    workflow: { instructions: "Check address", team: {
        drafting: "findings-drafting@1", critic: "terms-critic@1", max_passes: 2, comparison: "notice-change@1",
    } },
    sample: { original: 30, amended: 47, ceiling: 45, missing_schedule: false },
    result: { status: "passed", excess: 2, delta: 17 },
};

it("reopens the server test and invalidates it on edits to terms, skills or instructions", async () => {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue({ ...installed, draft: builderDraft });
    render(<AgentWorkspacePage />);
    const save = () => screen.getByRole("button", { name: "Save private version" });
    expect(await screen.findByText(/would prepare a report/)).toBeVisible();
    expect(screen.getByText(/Change from original .days. · 17/)).toBeVisible();
    expect(screen.getByLabelText("Private reviewer instructions")).toHaveValue("Check address");
    expect(save()).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Amended notice days"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Test example" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("1–999");
    for (const edit of [
        () => fireEvent.change(screen.getByLabelText("Private reviewer instructions"), { target: { value: "Update" } }),
        () => fireEvent.click(screen.getByLabelText(/Include change from/)),
        () => fireEvent.change(screen.getByLabelText("Review specialist"), { target: { value: "completeness-critic@1" } }),
    ]) {
        expect(save()).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
        expect(save()).toBeEnabled();
        edit();
        expect(save()).toBeDisabled();
        expect(screen.queryByText(/would prepare a report/)).toBeNull();
    }
    expect(mocks.write).not.toHaveBeenCalled();
});

it("requires a passing server test and saves only the tested ID without copying automatically", async () => {
    mocks.params.set("view", "builder");
    const draft = { ...builderDraft, id: "failed", minimum_days: 3, result: { status: "below_minimum", excess: 2, delta: 17 } };
    mocks.read.mockResolvedValue({ ...installed, draft });
    mocks.write.mockResolvedValueOnce({ ...installed, draft: builderDraft })
        .mockResolvedValueOnce({ ...installed, versions: [{ id: "v", revision: 1, name: "Supplier", minimum_days: 1 }] });
    render(<AgentWorkspacePage />);
    expect(await screen.findByText(/No report would be prepared/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save private version" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Minimum days above the ceiling"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Test example" }));
    expect(await screen.findByText(/would prepare a report/)).toBeVisible();
    expect(mocks.write).toHaveBeenCalledWith("firm", { action: "test", revision: 0, draft_id: "failed",
        input: { name: "Supplier", minimum_days: 1, sample: builderDraft.sample, workflow: builderDraft.workflow } });
    fireEvent.click(screen.getByRole("button", { name: "Save private version" }));
    expect(await screen.findByText(/Supplier · Version 1/)).toBeVisible();
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "save", revision: 0, draft_id: "tested" });
    expect(mocks.push).not.toHaveBeenCalled();
});

it("removes stale resources immediately when the workspace changes", async () => {
    mocks.params.set("view", "mine");
    mocks.read.mockResolvedValueOnce(installed);
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByText("Contract Review")).toBeVisible();
    mocks.workspace.mockReturnValue("personal");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.queryByText("Contract Review")).toBeNull();
    expect(await screen.findByText(/No installed agents/)).toBeVisible();
    expect(mocks.read).toHaveBeenLastCalledWith("personal", expect.any(AbortSignal));
});

it("routes skills and the configured review team through an editor-only Matter choice", async () => {
    mocks.params.set("view", "resources");
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByText("Notice period comparison")).toBeVisible();
    expect(screen.getByRole("link", { name: "Choose a Matter" })).toHaveAttribute("href", "/agents?view=overview&start=contract");
    expect(screen.queryByText("Ontario email formation")).not.toBeInTheDocument();
    mocks.params.set("view", "teams");
    view.rerender(<AgentWorkspacePage />);
    const start = screen.getByRole("link", { name: "Start Contract Review" });
    expect(start).toHaveAttribute("href", "/projects/a/drafts?intake=notice&team=full-terms-3");
    fireEvent.change(screen.getByLabelText("Drafting specialist"), { target: { value: "findings-drafting@1" } });
    fireEvent.change(screen.getByLabelText("Review specialist"), { target: { value: "completeness-critic@1" } });
    fireEvent.change(screen.getByLabelText("Maximum preparation attempts"), { target: { value: "2" } });
    expect(start).toHaveAttribute("href", "/projects/a/drafts?intake=notice&team=findings-complete-2");
    expect(within(screen.getByRole("region", { name: "Dispute" })).queryByText("Start Contract Review")).toBeNull();
    mocks.params = new URLSearchParams("view=overview&start=contract");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("link", { name: "Start Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice");
    expect(within(screen.getByRole("region", { name: "Dispute" })).queryByText("Start Contract Review")).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("restores an earlier preset against the current revision without activating a copy", async () => {
    mocks.params.set("view", "builder");
    const previous = { id: "first", revision: 1, name: "First preset", minimum_days: 2 };
    const current = { id: "second", revision: 2, name: "Second preset", minimum_days: 3 };
    mocks.read.mockResolvedValue({ ...installed, versions: [current, previous] });
    mocks.write.mockResolvedValue({ ...installed, versions: [{ ...previous, id: "third", revision: 3 }, current, previous] });
    render(<AgentWorkspacePage />);
    fireEvent.change(await screen.findByLabelText("Previous versions"), { target: { value: "first" } });
    fireEvent.click(screen.getByRole("button", { name: "Restore as new version" }));
    expect(await screen.findByText("First preset · Version 3")).toBeVisible();
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("2");
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith("firm", { action: "restore", revision: 2, preset_id: "first" });
    expect(mocks.push).not.toHaveBeenCalled();
});

it("identifies the publisher on LexHub and finds a starter by publisher or version", async () => {
    render(<LexHubPage />);
    expect(screen.getByRole("heading", { name: "LexHub", level: 1 })).toBeVisible();
    expect(screen.getByText("NorthWrit")).toBeVisible();
    const search = await screen.findByRole("searchbox", { name: "Search agents and skills" });
    for (const value of ["northwrit official", "CONTRACT-NOTICE@1"]) {
        fireEvent.change(search, { target: { value } });
        expect(screen.getByText("NorthWrit Official · contract-notice@1")).toBeVisible();
    }
    fireEvent.change(search, { target: { value: "research-ai@1" } });
    expect(screen.getByText(/No matching agents/)).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("matches a task locally, selects an editable Matter and requires explicit continuation", async () => {
    render(<AgentWorkspacePage />);
    expect(await screen.findByText("Avery")).toBeVisible();
    const task = screen.getByRole("textbox", { name: "Describe your task" });
    fireEvent.change(task, { target: { value: "Review notice @" } });
    expect(screen.getAllByRole("button", { name: "Use this Matter" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Use this Matter" }));
    fireEvent.click(screen.getByRole("button", { name: "Review task" }));
    expect(screen.getByRole("link", { name: "Continue to Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice");
    fireEvent.change(task, { target: { value: "Unrelated tax question" } });
    fireEvent.click(screen.getByRole("button", { name: "Review task" }));
    expect(screen.getByText(/No matching skill/)).toBeVisible();
    fireEvent.change(task, { target: { value: "/" } });
    expect(screen.queryByText("Ontario email formation")).toBeNull();
    fireEvent.click(screen.getByText("Notice period comparison"));
    expect(task).toHaveValue("Notice period comparison");
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(screen.getByRole("textbox", { name: "Describe your task" })).toHaveValue("");
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
});

it("pins the saved source to its own Matter and clears it on workspace change", async () => {
    const row = { project_id: "matter/a", id: "r/1", matter: "Acme", created_at: "2026-12-24", agent: "contract",
        product_id: "p", version_id: "v", status: "completed" };
    mocks.read.mockResolvedValueOnce({ ...empty, sources: [row], recent: [row] }).mockResolvedValueOnce(empty);
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByRole("link", { name: /Contract Review.*Acme/ })).toHaveAttribute("href",
        "/projects/matter%2Fa/agents?notice=r%2F1&product=p&version=v");
    fireEvent.click(screen.getByRole("button", { name: "Choose a Matter" }));
    fireEvent.click(screen.getByRole("button", { name: /Acme/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review task" }));
    expect(screen.getByRole("link", { name: "Open saved setup" })).toHaveAttribute("href", "/projects/matter%2Fa/agents?view=builder&source=r%2F1");
    mocks.workspace.mockReturnValue("other");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.queryByText(/Acme/)).toBeNull();
    expect(screen.queryByText("Open saved setup")).toBeNull();
    expect(await screen.findByText("Your workspace")).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("enters pickers from the end of a task and restores focus without losing the draft", async () => {
    render(<AgentWorkspacePage />);
    await screen.findByText("Your workspace");
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Describe your task" });
    const down = () => fireEvent.keyDown(box, { key: "ArrowDown" });
    box.focus();
    fireEvent.change(box, { target: { value: "Check my draft @" } });
    box.setSelectionRange(1, 1);
    down();
    expect(box).toHaveFocus();
    box.setSelectionRange(box.value.length, box.value.length);
    fireEvent.keyDown(box, { key: "ArrowDown", shiftKey: true });
    expect(box).toHaveFocus();
    down();
    const search = screen.getByRole("searchbox");
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Check my draft @");
    fireEvent.click(screen.getByRole("button", { name: "Choose a Matter" }));
    fireEvent.click(screen.getByRole("button", { name: "Use this Matter" }));
    expect(box).toHaveValue("Check my draft ");
    fireEvent.change(box, { target: { value: "Check my draft /" } });
    down();
    const option = screen.getByRole("button", { name: /Notice period comparison/ });
    expect(option).toHaveFocus();
    fireEvent.click(option);
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Check my draft ");
    fireEvent.click(screen.getByRole("button", { name: "Review task" }));
    expect(screen.getByRole("link", { name: "Continue to Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice");
    fireEvent.click(screen.getByRole("button", { name: "Remove selected skill" }));
    expect(box).toHaveFocus();
    expect(screen.queryByRole("link", { name: "Continue to Contract Review" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review task" }));
    expect(screen.getByText(/No matching skill/)).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
});

it("keeps the typed task and the chosen saved review together until explicit removal", async () => {
    const row = { project_id: "a", id: "r1", matter: "Purchase", created_at: "2026-12-24", agent: "contract" };
    mocks.read.mockResolvedValue({ ...empty, sources: [row] });
    render(<AgentWorkspacePage />);
    await screen.findByText("Your workspace");
    const box = screen.getByRole("textbox", { name: "Describe your task" });
    fireEvent.change(box, { target: { value: "Inspect the renewal @" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const saved = screen.getByRole("button", { name: /Purchase/ });
    expect(saved).toHaveFocus();
    fireEvent.click(saved);
    expect(box).toHaveValue("Inspect the renewal ");
    fireEvent.change(box, { target: { value: "Inspect the renewal dates" } });
    fireEvent.click(screen.getByRole("button", { name: "Review task" }));
    expect(screen.getByRole("link", { name: "Open saved setup" })).toHaveAttribute("href", "/projects/a/agents?view=builder&source=r1");
    fireEvent.click(screen.getByRole("button", { name: "Remove saved review" }));
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Inspect the renewal dates");
    expect(screen.queryByRole("link", { name: "Open saved setup" })).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("shows the current private preset and restores the latest matching run for each installed agent", async () => {
    mocks.params.set("view", "mine");
    const review = { id: "r/1", agent: "contract", project_id: "a", matter: "Purchase", status: "review",
        pending: true, product_id: "draft", version_id: "v2" };
    const memo = { id: "m", agent: "memo", project_id: "pilot", matter: "Email", status: "completed" };
    mocks.read.mockResolvedValue({ ...empty, installed: ["contract-notice@1", "research-ai@1"], memo_project: "pilot",
        draft: builderDraft, versions: [{ name: "Previous", revision: 1 }],
        recent: [{ ...memo, project_id: "old", matter: "Old pilot" }, review, memo, { ...review, id: "earlier" }] });
    render(<AgentWorkspacePage />);
    const search = await screen.findByRole("searchbox");
    expect(screen.getByText("Private draft · Supplier")).toBeVisible();
    expect(screen.queryByText(/Old pilot|Previous/)).toBeNull();
    expect(within(screen.getByRole("region", { name: "Recent activity" })).getAllByRole("link")).toHaveLength(2);
    expect(screen.getByText("Private draft · Supplier").closest("article")).not.toHaveTextContent("Purchase");
    expect(screen.getByRole("link", { name: /Latest Contract Review.*Purchase.*Awaiting your review/ })).toHaveAttribute("href",
        "/projects/a/agents?notice=r%2F1&product=draft&version=v2");
    expect(screen.getByRole("link", { name: /Latest Research Memo.*Email.*Memo approved/ })).toHaveAttribute("href",
        "/projects/pilot/agents?run=m");
    fireEvent.change(search, { target: { value: "SUPPLIER" } });
    expect(screen.getByText("Contract Review")).toBeVisible();
    expect(screen.queryByText("Research Memo")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveFocus();
    expect(screen.getByText("Research Memo")).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps private activity and preset searches out of LexHub and cancels stale removal prompts", async () => {
    mocks.params.set("view", "installed");
    mocks.read.mockResolvedValue({ ...installed, draft: builderDraft, recent: [{ agent: "contract", matter: "Purchase" }] });
    render(<LexHubPage />);
    const search = await screen.findByRole("searchbox");
    expect(screen.queryByText(/Purchase|Supplier/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("button", { name: "Confirm removal" })).toBeVisible();
    fireEvent.change(search, { target: { value: "Supplier" } });
    expect(screen.getByText(/No matching agents/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.queryByRole("button", { name: "Confirm removal" })).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("distinguishes an unsaved edit from a private version and restores it on discard", async () => {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue({ ...installed, versions: [{ name: "Renewals", revision: 3, minimum_days: 1 }] });
    render(<AgentWorkspacePage />);
    expect(await screen.findByText("Private version 3")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "R" } });
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    expect(screen.getByRole("button", { name: "Test example" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByLabelText("Preset name")).toHaveValue("Renewals");
    expect(screen.getByText("Private version 3")).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
});

const pendingReview = {
    id: "r1", matter: "Alder", project_id: "a", agent: "contract", product_id: "draft", version_id: "v1",
    created_at: "2026-01-20T12:00:00Z", status: "review", pending: true, review_until: "2099-01-22T01:00:00Z",
};

it("filters the authorized run list without starting jobs or searching beyond it", async () => {
    mocks.params.set("view", "runs");
    const memo = { ...pendingReview, id: "m1", agent: "memo", status: "completed", pending: false, matter: "Cedar" };
    mocks.read.mockResolvedValue({ ...empty, recent: [pendingReview, memo] });
    render(<AgentWorkspacePage />);
    const box = screen.getByRole("searchbox");
    expect(await screen.findByRole("link", { name: /Cedar.*Memo approved/ })).toHaveAttribute("href", "/projects/a/agents?run=m1");
    const toggle = screen.getByRole("button", { name: "Needs review" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Cedar")).toBeNull();
    expect(screen.getByRole("link", { name: /Alder.*Review decision/ })).toHaveAttribute("href",
        "/projects/a/agents?notice=r1&product=draft&version=v1");
    fireEvent.change(box, { target: { value: "cedar" } });
    expect(screen.getByText(/No matches in this list/)).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByText("Cedar")).toBeVisible();
    fireEvent.change(box, { target: { value: "AWAITING" } });
    expect(screen.getByText("Alder")).toBeVisible();
    expect(screen.queryByText("Cedar")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(box).toHaveFocus();
    expect(screen.getByText("Cedar")).toBeVisible();
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("shows only pending decisions in server order and drops stale rows while refreshing", async () => {
    mocks.params.set("view", "approvals");
    const later = { ...pendingReview, id: "r2", matter: "Beacon", review_until: "2099-01-23T01:00:00Z" };
    mocks.read.mockResolvedValueOnce({ ...empty, pending: [pendingReview, later], pending_count: 13 });
    render(<AgentWorkspacePage />);
    expect(await screen.findByText("Showing 2 of 13 pending decisions.")).toBeVisible();
    expect(screen.getAllByRole("link", { name: /Review decision/ })[0]).toHaveTextContent("Alder");
    expect(screen.getAllByText(/Review by/)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Needs review" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "beacon" } });
    expect(screen.getByText("Showing 1 of 13 pending decisions.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh activity" }));
    expect(screen.queryByText("Beacon")).toBeNull();
    expect(await screen.findByText("No decisions waiting for you.")).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveValue("beacon");
    expect(mocks.write).not.toHaveBeenCalled();
});

it("describes the configured steps before opening a Matter and keeps resource results scoped", async () => {
    mocks.params.set("view", "teams");
    const view = render(<AgentWorkspacePage />);
    const sequence = within(screen.getByRole("region", { name: "Review sequence" }));
    fireEvent.change(screen.getByLabelText("Drafting specialist"), { target: { value: "findings-drafting@1" } });
    fireEvent.change(screen.getByLabelText("Review specialist"), { target: { value: "completeness-critic@1" } });
    fireEvent.change(screen.getByLabelText("Maximum preparation attempts"), { target: { value: "1" } });
    expect(sequence.getByText("Findings Drafting")).toBeVisible();
    expect(sequence.getByText("Completeness Review")).toBeVisible();
    expect(sequence.getByText(/One preparation attempt/)).toBeVisible();
    expect(sequence.getByText("Your decision")).toBeVisible();
    mocks.params.set("view", "resources");
    view.rerender(<AgentWorkspacePage />);
    const input = await screen.findByRole("searchbox", { name: "Search skills and procedures" });
    fireEvent.change(input, { target: { value: "pinned excerpts" } });
    expect(screen.getByText("Notice period comparison")).toBeVisible();
    fireEvent.change(input, { target: { value: "CiteCheck" } });
    expect(screen.getByText(/No matching skills/)).toBeVisible();
    expect(screen.queryByText("Ontario email formation")).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
});

it("removes private activity after a failed refresh and clears the search on workspace change", async () => {
    mocks.params.set("view", "runs");
    mocks.read.mockResolvedValueOnce({ ...empty, recent: [pendingReview] }).mockRejectedValueOnce(new Error("offline"));
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByText("Alder")).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Alder" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh activity" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Workspace unavailable");
    expect(screen.queryByText("Alder")).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh activity" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("No runs in this workspace yet.")).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveValue("Alder");
    mocks.workspace.mockReturnValue("another");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(await screen.findByText("No runs in this workspace yet.")).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("links eligible reviewers to the pilot Matter from Resources without displaying a contract example for the memo", async () => {
    mocks.params.set("view", "resources");
    mocks.read.mockResolvedValueOnce({ ...empty, memo_project: "pilot" });
    render(<AgentWorkspacePage />);
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "Ontario" } });
    expect(screen.getByRole("heading", { name: "Ontario email formation" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open Research Memo" })).toHaveAttribute("href", "/projects/pilot/agents?starter=memo");
    expect(screen.queryByRole("region", { name: "Notice comparison example" })).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("applies a proposal locally, preserves private guidance and requires retesting the exact setup", async () => {
    mocks.params.set("view", "builder");
    const prior = { ...builderDraft, workflow: { instructions: "Check address", team: {
        drafting: "work-product-drafting@1", critic: "completeness-critic@1", max_passes: 4,
    } } };
    mocks.read.mockResolvedValue({ ...installed, draft: prior });
    mocks.write.mockResolvedValue({ ...installed, draft: { ...prior, id: "retested", minimum_days: 2,
        workflow: { ...prior.workflow, team: { ...prior.workflow.team, drafting: "findings-drafting@1", comparison: "notice-change@1" } } } });
    render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Describe changes" }));
    const button = (name: string) => screen.getByRole("button", { name });
    fireEvent.click(await screen.findByRole("button", { name: "Use example" }));
    expect(button("Save private version")).toBeEnabled();
    fireEvent.click(button("Review setup"));
    expect(screen.getByRole("heading", { name: "Proposed settings" })).toHaveFocus();
    expect(screen.queryByLabelText("Minimum days above the ceiling")).toBeNull();
    expect(button("Save private version")).toBeDisabled();
    fireEvent.click(button("Apply changes"));
    expect(screen.getByLabelText("Preset name")).toHaveFocus();
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("2");
    expect(screen.getByLabelText("Drafting specialist")).toHaveValue("findings-drafting@1");
    expect(screen.getByLabelText(/Include change from/)).toBeChecked();
    expect(screen.getByLabelText("Private reviewer instructions")).toHaveValue("Check address");
    expect(screen.queryByText(/would prepare a report/)).toBeNull();
    expect(button("Save private version")).toBeDisabled();
    expect(mocks.write).not.toHaveBeenCalled();
    fireEvent.click(button("Test example"));
    expect(mocks.write).toHaveBeenCalledWith("firm", { action: "test", revision: 0, draft_id: prior.id, input: {
        name: "Supplier", minimum_days: 2, workflow: { instructions: "Check address", team: {
            ...prior.workflow.team, drafting: "findings-drafting@1", comparison: "notice-change@1",
        } }, sample: prior.sample,
    } });
    expect(await screen.findByText(/would prepare a report/)).toBeVisible();
    expect(button("Save private version")).toBeEnabled();
});

it("blocks partial proposals, permits correction and cancels without losing existing edits", async () => {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue({ ...installed, draft: builderDraft });
    render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Describe changes" }));
    const task = await screen.findByRole("textbox", { name: "Describe a notice review" });
    const threshold = screen.getByLabelText("Minimum days above the ceiling");
    fireEvent.change(threshold, { target: { value: "7" } });
    fireEvent.change(task, { target: { value: "Always prepare a report. Email the supplier." } });
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    expect(screen.getByText(/“Email the supplier”/)).toBeVisible();
    expect(screen.getByText(/cannot send or share reports/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull();
    fireEvent.change(task, { target: { value: "Always prepare a report." } });
    expect(screen.queryByText("Clarify your request")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel preview" }));
    expect(task).toHaveFocus();
    expect(task).toHaveValue("Always prepare a report.");
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("7");
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Renewal" } });
    expect(screen.queryByText("Proposed settings")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("0");
    expect(screen.getByLabelText("Preset name")).toHaveValue("Renewal");
    expect(screen.getByLabelText(/Include change from/)).toBeChecked();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("does not apply a no-op, and drops description and preview on a workspace switch", async () => {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue({ ...installed, draft: builderDraft });
    const view = render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Describe changes" }));
    const label = "Describe a notice review";
    fireEvent.change(await screen.findByLabelText(label), { target: { value: "Show findings only." } });
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    expect(screen.getByText("These settings already match your request.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull();
    mocks.workspace.mockReturnValue("another");
    view.rerender(<AgentWorkspacePage />);
    expect(await screen.findByLabelText(label)).toHaveValue("");
    expect(screen.queryByText("Proposed settings")).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps adjustments in the preview until applied and rejects invalid minimums", async () => {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue({ ...installed, draft: builderDraft });
    render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Describe changes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use example" }));
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    const minimum = screen.getByLabelText("Proposed minimum days above the limit");
    fireEvent.change(minimum, { target: { value: "1000" } });
    expect(screen.getByRole("alert")).toHaveTextContent("0 to 999");
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull();
    fireEvent.change(minimum, { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Proposed drafting style"), { target: { value: "work-product-drafting@1" } });
    fireEvent.click(screen.getByLabelText("Compare with the original term"));
    expect(screen.getAllByText("Manually adjusted")).toHaveLength(3);
    expect(screen.queryByLabelText("Minimum days above the ceiling")).toBeNull();
    expect(screen.queryByLabelText(/Include change from/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("4");
    expect(screen.getByLabelText("Drafting specialist")).toHaveValue("work-product-drafting@1");
    expect(screen.getByLabelText(/Include change from/)).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save private version" })).toBeDisabled();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("limits automatic matching to complete requests and never replaces the lawyer's instructions", async () => {
    render(<AgentWorkspacePage />);
    const box = await screen.findByRole("textbox", { name: "Describe your task" });
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    press("Choose a Matter");
    press("Use this Matter");
    for (const value of ["Check the audit rights in the agreement.", "Review termination liability.",
        "Check the notice address", "Review the playbook", "Compare notice periods and draft a letter"]) {
        fireEvent.change(box, { target: { value } });
        press("Review task");
        expect(screen.queryByRole("link", { name: "Continue to Contract Review" })).toBeNull();
        expect(screen.getByRole("link", { name: "open Assistant" })).toHaveAttribute("href", "/assistant");
        press("Compare notice periods");
        expect(box).toHaveValue(value);
        expect(box).toHaveFocus();
        press("Remove selected skill");
        expect(box).toHaveValue(value);
    }
    const mixed = "Compare the notice periods and email the supplier.";
    fireEvent.change(box, { target: { value: mixed } });
    press("Review task");
    expect(screen.queryByRole("link", { name: "Continue to Contract Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compare notice periods" })).toBeNull();
    press("Compare notice periods only");
    expect(box).toHaveValue(mixed);
    press("Review task");
    expect(screen.getByRole("link", { name: "Continue to Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice");
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
});

it("opens legacy catalog links in Discover without duplicating the inventory", async () => {
    mocks.params.set("view", "agents");
    render(<LexHubPage />);
    expect(await screen.findByText("Discover legal agents")).toBeVisible();
    const nav = within(screen.getByRole("navigation", { name: "LexHub sections" }));
    expect(nav.getByRole("link", { name: "Discover" })).toHaveAttribute("aria-current", "page");
    expect(nav.queryByRole("link", { name: "Agents" })).toBeNull();
    expect(nav.getByRole("link", { name: "Installed" })).toHaveAttribute("href", "/lexhub?view=installed");
});

const apiFailure = (status: number) => new NorthWritApiError({ message: "Request failed", status });
const draftLibrary = { ...installed, draft: builderDraft };
async function openBuilder() {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValueOnce(draftLibrary);
    const view = render(<AgentWorkspacePage />);
    await screen.findByDisplayValue("Supplier");
    return view;
}
const editSetting = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const clickAction = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("reapplies only checked edits to the latest identity and invalidates even a passing server test", async () => {
    await openBuilder();
    editSetting("Preset name", "Edited here");
    editSetting("Minimum days above the ceiling", "5");
    editSetting("Private reviewer instructions", "My reminder");
    mocks.write.mockRejectedValueOnce(apiFailure(409));
    const latest = { ...builderDraft, name: "Edited there", id: "other", minimum_days: 2,
        workflow: { ...builderDraft.workflow, instructions: "Updated there" },
        sample: { ...builderDraft.sample, original: 31 } };
    mocks.read.mockResolvedValueOnce({ ...installed, draft: latest });
    clickAction("Test example");
    const comparison = within(await screen.findByRole("region", { name: "Draft recovery" }));
    expect(await comparison.findByText("Edited there")).toBeVisible();
    expect(comparison.getByText("Edited here")).toBeVisible();
    expect(comparison.getByText("Supplier")).toBeVisible();
    expect(comparison.queryByRole("checkbox", { name: /original notice/ })).toBeNull();
    expect(comparison.getByRole("button", { name: "Reapply selected edits" })).toBeDisabled();
    clickAction("Use latest");
    clickAction("Cancel");
    fireEvent.click(comparison.getByLabelText("Keep my minimum days above the ceiling"));
    fireEvent.click(comparison.getByLabelText("Keep my private reviewer instructions"));
    clickAction("Reapply selected edits");
    expect(screen.getByLabelText("Preset name")).toHaveFocus();
    expect(screen.getByLabelText("Preset name")).toHaveValue("Edited there");
    expect(screen.getByLabelText("Original notice days")).toHaveValue("31");
    expect(screen.getByRole("button", { name: "Save private version" })).toBeDisabled();
    expect(screen.queryByText(/would prepare a report/)).toBeNull();
    expect(mocks.write).toHaveBeenCalledTimes(1);
    mocks.write.mockRejectedValueOnce(apiFailure(409));
    mocks.read.mockResolvedValueOnce({ ...installed, draft: { ...latest, id: "third", minimum_days: 4 } });
    clickAction("Test example");
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "test", draft_id: "other", revision: 0,
        input: { name: latest.name, minimum_days: 5, workflow: { ...latest.workflow, instructions: "My reminder" }, sample: latest.sample } });
    expect(await within(await screen.findByRole("region", { name: "Draft recovery" })).findByText("4")).toBeVisible();
    expect(screen.getByLabelText("Keep my minimum days above the ceiling")).not.toBeChecked();
    clickAction("Use latest");
    clickAction("Discard my edits");
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("4");
    expect(screen.getByLabelText("Private reviewer instructions")).toHaveValue("Updated there");
    expect(mocks.write).toHaveBeenCalledTimes(2);
});

it("retries only the read after an offline write and keeps local fields when the stored draft is unchanged", async () => {
    await openBuilder();
    clickAction("Describe changes");
    editSetting("Describe a notice review", "Show findings only.");
    editSetting("Preset name", "Keep this draft");
    mocks.write.mockRejectedValueOnce(new TypeError("network"));
    mocks.read.mockRejectedValueOnce(new TypeError("network")).mockResolvedValueOnce(draftLibrary);
    clickAction("Save private draft");
    fireEvent.click(await screen.findByRole("button", { name: "Retry check" }));
    fireEvent.click(await screen.findByRole("button", { name: "Return to editor" }));
    expect(screen.getByLabelText("Preset name")).toHaveValue("Keep this draft");
    expect(screen.getByLabelText("Describe a notice review")).toHaveValue("Show findings only.");
    expect(JSON.stringify(mocks.write.mock.calls)).not.toContain("Show findings only.");
    expect(screen.getByRole("button", { name: "Save private version" })).toBeDisabled();
    expect(mocks.write).toHaveBeenCalledTimes(1);
});

it("accepts a matching stored test after a dropped response without repeating it", async () => {
    await openBuilder();
    editSetting("Preset name", "Recovered test");
    mocks.write.mockRejectedValueOnce(new TypeError("network"));
    mocks.read.mockResolvedValueOnce({ ...installed, draft: { ...builderDraft, id: "new-id", name: "Recovered test" } });
    clickAction("Test example");
    fireEvent.click(await screen.findByRole("button", { name: "Open latest settings" }));
    expect(mocks.write).toHaveBeenCalledTimes(1);
    mocks.write.mockResolvedValueOnce(installed);
    clickAction("Save private version");
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "save", revision: 0, draft_id: "new-id" });
    await screen.findByText("Private version saved.");
});

it.each([401, 403, 404])("removes private data on access loss (%i)", async status => {
    await openBuilder();
    mocks.write.mockRejectedValueOnce(apiFailure(status));
    clickAction("Test example");
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByDisplayValue("Check address")).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(1);
});

it.each(["revoked", "uninstalled"])("clears notes when the recovery read finds the setup %s", async reason => {
    await openBuilder();
    mocks.write.mockRejectedValueOnce(apiFailure(409));
    if (reason === "revoked") mocks.read.mockRejectedValueOnce(apiFailure(403));
    else mocks.read.mockResolvedValueOnce(empty);
    clickAction("Test example");
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByDisplayValue("Check address")).toBeNull();
});

it.each(["account", "workspace"] as const)("ignores late private draft reads after an %s change", async scope => {
    const view = await openBuilder();
    let answer!: (data: typeof draftLibrary) => void;
    mocks.read.mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockResolvedValueOnce(installed);
    mocks.write.mockRejectedValueOnce(apiFailure(409));
    clickAction("Test example");
    await screen.findByRole("region", { name: "Draft recovery" });
    // The panel appears just before its read starts.
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    const signal = mocks.read.mock.calls[1][1];
    mocks[scope].mockReturnValue("other");
    view.rerender(<AgentWorkspacePage />);
    expect(signal.aborted).toBe(true);
    await act(async () => answer(draftLibrary));
    expect(await screen.findByLabelText("Private reviewer instructions")).toHaveValue("");
    expect(screen.queryByDisplayValue("Check address")).toBeNull();
});

it("opens the latest draft directly if only the other tab made changes", async () => {
    await openBuilder();
    mocks.write.mockRejectedValueOnce(apiFailure(409));
    mocks.read.mockResolvedValueOnce({ ...installed, draft: { ...builderDraft, id: "later", name: "Newer review" } });
    clickAction("Save private version");
    const panel = within(await screen.findByRole("region", { name: "Draft recovery" }));
    expect(await panel.findByText("Newer review")).toBeVisible();
    expect(panel.queryByRole("checkbox")).toBeNull();
    expect(panel.queryByRole("button", { name: "Use latest" })).toBeNull();
    clickAction("Open latest settings");
    expect(screen.getByLabelText("Preset name")).toHaveValue("Newer review");
    expect(mocks.write).toHaveBeenCalledTimes(1);
});

it("retests against the new version when the other tab has already saved the draft", async () => {
    await openBuilder();
    editSetting("Preset name", "Keep my title");
    mocks.write.mockRejectedValueOnce(apiFailure(409)).mockResolvedValueOnce(draftLibrary);
    const version = { id: "version-2", revision: 2, name: "New preset", minimum_days: 2, workflow: builderDraft.workflow };
    mocks.read.mockResolvedValueOnce({ ...installed, versions: [version] });
    clickAction("Save private draft");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Keep my preset name" }));
    clickAction("Reapply selected edits");
    expect(screen.getByRole("button", { name: "Save private version" })).toBeDisabled();
    clickAction("Test example");
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "test", draft_id: null, revision: 2,
        input: expect.objectContaining({ name: "Keep my title", minimum_days: 2, workflow: version.workflow }) });
    await screen.findByText("Sample test complete. Draft saved.");
});

it("keeps validation failures editable without fetching or replacing the form", async () => {
    await openBuilder();
    editSetting("Preset name", "Still editing");
    mocks.write.mockRejectedValueOnce(apiFailure(400));
    clickAction("Save private draft");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByLabelText("Preset name")).toHaveValue("Still editing");
    expect(mocks.read).toHaveBeenCalledTimes(1);
    editSetting("Preset name", "Revised");
    expect(screen.queryByRole("alert")).toBeNull();
});

it("does not start recovery for a late write failure after switching accounts", async () => {
    const view = await openBuilder();
    let fail!: (error: Error) => void;
    mocks.write.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    clickAction("Test example");
    mocks.account.mockReturnValue("other");
    mocks.read.mockResolvedValueOnce(installed);
    view.rerender(<AgentWorkspacePage />);
    await screen.findByLabelText("Private reviewer instructions");
    await act(async () => fail(apiFailure(409)));
    expect(screen.getByLabelText("Private reviewer instructions")).toHaveValue("");
    expect(screen.queryByRole("region", { name: "Draft recovery" })).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(2);
});


it("keeps the inbox opt-in and leaves LexHub and explicit overview links intact", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "0");
    mocks.params.set("view", "inbox");
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByRole("region", { name: "Workspace overview" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Agent Inbox" })).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    view.rerender(<LexHubPage />);
    expect(await screen.findByRole("link", { name: "Discover" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: "Agent Inbox" })).toBeNull();
    mocks.params.set("view", "overview");
    view.rerender(<AgentWorkspacePage />);
    expect(await screen.findByRole("region", { name: "Workspace overview" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Agent Inbox" })).toHaveAttribute("href", "/agents?view=inbox");
});

it("lists only delivered sections in the sidebar and counts each pending decision once", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.read.mockResolvedValue({ ...empty, pending: [pendingReview], pending_count: 3 });
    render(<AgentWorkspacePage />);
    const sidebar = screen.getByRole("navigation", { name: "Agents sections" });
    expect(await within(sidebar).findByText("3")).toBeVisible();
    expect(within(sidebar).getAllByRole("link").map(el => [el.getAttribute("href"), el.textContent])).toEqual([
        ["/agents?view=inbox", "Agent Inbox"], ["/agents?view=mine", "My Agents"], ["/agents?view=builder", "Agent Builder"],
        ["/agents?view=teams", "Legal Teams"], ["/agents?view=runs", "Tasks & Runs"], ["/agents?view=approvals", "Approvals3"],
        ["/agents?view=resources", "Resources"],
    ]);
    expect(within(sidebar).getByRole("link", { name: "Agent Inbox" })).toHaveAttribute("aria-current", "page");
    expect(within(sidebar).getByRole("link", { name: "Approvals" })).toHaveAccessibleDescription("3 pending");
    expect(screen.getAllByRole("navigation", { name: "Agents sections" })).toHaveLength(1);
});

it.each([
    ["runs", "Tasks & Runs", "Tasks & Runs"], ["approvals", "Approvals", "Approvals"],
    ["teams", "Legal Teams", "Contract Review team"], ["resources", "Resources", "Resources"],
])("opens the existing %s link from the sidebar", async (view, label, heading) => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", view);
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
    const current = screen.getByRole("navigation", { name: "Agents sections" }).querySelectorAll("[aria-current]");
    expect([...current].map(el => el.textContent)).toEqual([label]);
});

it("keeps one set of team choices across member pages and carries it into the Matter", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const replace = vi.spyOn(window.history, "replaceState");
    try {
        mocks.params = new URLSearchParams("view=teams");
        const view = render(<AgentWorkspacePage />);
        const open = (tab: string) => {
            mocks.params = new URLSearchParams(tab ? "view=teams&tab=" + tab : "view=teams");
            view.rerender(<AgentWorkspacePage />);
        };
        const tabs = within(screen.getByRole("navigation", { name: "Team members" }));
        expect(tabs.getAllByRole("link").map(el => el.textContent)).toEqual(["Team settings", "Master Agent",
            "Evidence Review", "Contract Review", "Work Product Drafting", "Term Review"]);
        expect(within(screen.getByRole("region", { name: "Members" })).getAllByRole("listitem")).toHaveLength(6);
        expect(screen.getByRole("link", { name: "Start Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice&team=full-terms-3");
        expect(replace).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText("Maximum preparation attempts"), { target: { value: "2" } });
        expect(screen.getByText("2 attempts are used")).toBeVisible();

        within(screen.getByRole("region", { name: "Members" })).getByRole("link", { name: "Work Product Drafting" }).focus();
        open("drafting");
        expect(screen.queryByRole("region", { name: "Members" })).toBeNull();
        expect(screen.getByRole("heading", { name: "Work Product Drafting" })).toHaveFocus();
        fireEvent.change(screen.getByLabelText("Drafting specialist"), { target: { value: "findings-drafting@1" } });
        expect(screen.getByRole("heading", { name: "Findings Drafting" })).toBeVisible();
        expect(screen.getByText("A private draft report without suggested wording.")).toBeVisible();
        expect(replace).toHaveBeenLastCalledWith(null, "", "/agents?view=teams&tab=drafting&team=findings-terms-2");

        tabs.getByRole("link", { name: "Term Review" }).focus();
        open("critic");
        expect(tabs.getByRole("link", { name: "Term Review" })).toHaveFocus();
        fireEvent.change(screen.getByLabelText("Review specialist"), { target: { value: "completeness-critic@1" } });
        expect(screen.getByText(/or you report a missing schedule/)).toBeVisible();
        expect(tabs.getByRole("link", { name: "Completeness Review" })).toHaveAttribute("aria-current", "page");

        open("evidence");
        expect(screen.getByRole("heading", { name: "Evidence Review" })).toBeVisible();
        expect(screen.queryByRole("combobox")).toBeNull();

        open("");
        expect(screen.getByLabelText("Maximum preparation attempts")).toHaveValue("2");
        expect(screen.getByRole("link", { name: "Start Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice&team=findings-complete-2");
        expect(within(screen.getByRole("region", { name: "Dispute" })).queryByText("Start Contract Review")).toBeNull();
        expect(mocks.write).not.toHaveBeenCalled();
    } finally {
        replace.mockRestore();
    }
});

it("restores a team from its link and replaces an invalid one with the default", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params = new URLSearchParams("view=teams&tab=critic&team=findings-complete-1");
    const view = render(<AgentWorkspacePage />);
    expect(screen.getByLabelText("Review specialist")).toHaveValue("completeness-critic@1");
    expect(screen.queryByRole("alert")).toBeNull();
    view.unmount();
    mocks.params = new URLSearchParams("view=teams&tab=unknown&team=findings-auto-9");
    render(<AgentWorkspacePage />);
    expect(screen.getByRole("alert")).toHaveTextContent("This team link isn’t valid. The default team is shown.");
    expect(screen.getByRole("link", { name: "Start Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice&team=full-terms-3");
    fireEvent.change(screen.getByLabelText("Maximum preparation attempts"), { target: { value: "1" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("The only attempt is used")).toBeVisible();
});

it("gives the sidebar back when the page closes and never takes it for LexHub", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const { rerender } = render(<AgentWorkspacePage />);
    expect(screen.getByRole("complementary")).toContainElement(screen.getByRole("navigation", { name: "Agents sections" }));
    rerender(<><PanelHost /><LexHubPage /></>);
    expect(await screen.findByRole("navigation", { name: "LexHub sections" })).toBeVisible();
    expect(screen.getByRole("complementary")).toBeEmptyDOMElement();
});

const catalogLink = (query: string) => {
    mocks.params = new URLSearchParams(query);
    return <><PanelHost /><LexHubPage /></>;
};

it("lists only delivered LexHub sections and opens older links in Agents", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
    const view = render(catalogLink(""));
    const nav = within(screen.getByRole("complementary")).getByRole("navigation", { name: "LexHub sections" });
    expect(within(nav).getAllByRole("link").map(el => [el.getAttribute("href"), el.textContent])).toEqual([
        ["/lexhub?view=agents", "Agents"], ["/lexhub?view=skills", "Legal Skills"], ["/lexhub?view=installed", "Installed"]]);
    expect(screen.getAllByRole("navigation", { name: "LexHub sections" })).toHaveLength(1);
    for (const query of ["", "view=discover", "view=agents", "view=mcp"]) {
        view.rerender(catalogLink(query));
        expect(await screen.findByRole("article", { name: "Contract Review" })).toBeVisible();
        expect(nav.querySelector("[aria-current]")).toHaveTextContent("Agents");
    }
    // Agents keeps its own menu when only this switch is on.
    mocks.params = new URLSearchParams();
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("complementary")).toBeEmptyDOMElement();
});

it("adds Apps, Connected Apps and filing only when all three switches are on", async () => {
    mocks.filings.mockResolvedValue({ policy: { enabled: false, revision: 0, can_manage: false, changed_at: null, changed_by: null },
        connection: { state: "disconnected", account: null }, reports: [] });
    const switches = ["NEXT_PUBLIC_AGENT_INBOX", "NEXT_PUBLIC_LEXHUB_CATALOG", "NEXT_PUBLIC_LEXHUB_APPS"];
    const open = (off?: string) => {
        for (const name of switches) vi.stubEnv(name, name === off ? "0" : "1");
        return render(catalogLink("view=apps"));
    };
    for (const off of switches) {
        const view = open(off);
        expect((await screen.findAllByText("Contract Review")).length).toBeGreaterThan(0);
        expect(screen.queryByRole("link", { name: "Connected Apps" })).toBeNull();
        view.unmount();
    }
    expect(mocks.filings).not.toHaveBeenCalled();
    const view = open();
    const nav = within(screen.getByRole("navigation", { name: "LexHub sections" }));
    expect(nav.getAllByRole("link").map(el => el.textContent)).toEqual(["Agents", "Legal Skills", "Apps", "Connected Apps", "Installed"]);
    expect(await screen.findByRole("link", { name: "Google Drive" })).toBeVisible();
    view.unmount();
    mocks.params = new URLSearchParams("view=approvals");
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("region", { name: "File to Google Drive" })).toBeVisible();
});

it("adds an agent once, opens its page and lets the reader remove it there", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
    const view = render(catalogLink("view=agents"));
    const add = await screen.findByRole("button", { name: "Add to My Agents · Contract Review" });
    mocks.write.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(add);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(mocks.push).not.toHaveBeenCalled();
    mocks.write.mockResolvedValueOnce({ ...installed, versions: [{ name: "Supplier", revision: 3, minimum_days: 1 }] });
    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/lexhub?view=agents&item=contract-notice%401"));
    expect(mocks.write).toHaveBeenCalledTimes(2);
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "install", resource: "contract-notice@1" });
    expect(screen.getByText("Added")).toBeVisible();

    view.rerender(catalogLink("view=agents&item=contract-notice@1"));
    const heading = screen.getByRole("heading", { name: "Contract Review", level: 2 });
    expect(heading).toHaveFocus();
    expect(screen.getByRole("link", { name: "Choose a Matter" })).toHaveAttribute("href", "/agents?view=overview&start=contract");
    expect(screen.getByText("Setup version 3")).toBeVisible();
    expect(screen.queryByText(/Supplier/)).toBeNull();
    expect(screen.getByRole("region", { name: "Notice comparison example" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Remove" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    mocks.write.mockResolvedValueOnce(empty);
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Not added")).toBeVisible();
    expect(heading).toHaveFocus();
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "remove", resource: "contract-notice@1" });
});

it("explains a legal skill without offering to add it and keeps the search on the way back", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
    const view = render(catalogLink("view=skills"));
    const search = await screen.findByRole("searchbox", { name: "Search legal skills" });
    fireEvent.change(search, { target: { value: "NOTICE-REPORT@1" } });
    expect(screen.getByRole("link", { name: "Notice period comparison" })).toHaveAttribute("href", "/lexhub?view=skills&item=notice-report%401");
    view.rerender(catalogLink("view=skills&item=notice-report@1"));
    expect(screen.getByRole("heading", { name: "Notice period comparison", level: 2 })).toHaveFocus();
    expect(screen.getByText(/Evidence Review checks both pinned excerpts/)).toBeVisible();
    expect(screen.getByText("Requires Matter edit access. No external actions.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Contract Review" })).toHaveAttribute("href", "/lexhub?view=agents&item=contract-notice%401");
    expect(screen.queryByRole("button", { name: /Add/ })).toBeNull();
    view.rerender(catalogLink("view=skills"));
    expect(screen.getByRole("searchbox")).toHaveValue("NOTICE-REPORT@1");
    view.rerender(catalogLink("view=agents"));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(mocks.write).not.toHaveBeenCalled();
});

it.each(["view=agents&item=research-ai@1", "view=skills&item=research@2", "view=agents&item=unknown@1"])(
    "shows the same unavailable page for a restricted or unknown listing at %s", async query => {
        vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
        render(catalogLink(query));
        expect(await screen.findByRole("heading", { name: "This listing isn’t available" })).toBeVisible();
        expect(screen.queryByText(/Research|Ontario|pilot/)).toBeNull();
    });

it("offers the memo to its pilot and shows installed setup status without private names", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
    mocks.read.mockResolvedValue({ ...installed, memo_project: "pilot", draft: builderDraft,
        recent: [{ agent: "contract", matter: "Purchase" }] });
    const view = render(catalogLink("view=agents"));
    expect(await screen.findByRole("button", { name: "Add to My Agents · Research Memo" })).toBeEnabled();
    view.rerender(catalogLink("view=skills&item=research@2"));
    expect(screen.getByRole("heading", { name: "Ontario email formation", level: 2 })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Notice comparison example" })).toBeNull();
    view.rerender(catalogLink("view=installed"));
    const list = within(screen.getByRole("region", { name: "Your agents" }));
    expect(list.getAllByRole("listitem")).toHaveLength(1);
    expect(list.getByText(/Setup draft, not saved as a version/)).toBeVisible();
    expect(list.getByRole("link", { name: "Configure preset" })).toHaveAttribute("href", "/agents?view=builder");
    expect(screen.queryByText(/Purchase|Supplier/)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Supplier" } });
    expect(screen.getByText("No matching installed agents.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    mocks.write.mockResolvedValueOnce(empty);
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByRole("link", { name: "Browse agents" })).toHaveAttribute("href", "/lexhub?view=agents");
    expect(screen.getByRole("heading", { name: "Installed" })).toHaveFocus();
});

it("keeps the original section names and header navigation when the switch is off", async () => {
    mocks.params.set("view", "runs");
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("heading", { name: "Runs" })).toBeVisible();
    expect(screen.getByRole("complementary")).toBeEmptyDOMElement();
    const nav = within(screen.getByRole("navigation", { name: "Agents sections" }));
    expect(nav.getAllByRole("link").map(el => el.textContent)).toEqual(
        ["Overview", "My Agents", "Agent Builder", "Teams", "Runs", "Approvals", "Resources"]);
});

it("merges the two authorized windows once in deadline order and searches only loaded activity", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const memo = { ...pendingReview, id: "m", matter: "Beacon", agent: "memo", review_until: "2099-01-23T01:00:00Z" };
    const history = ["failed", "running", "completed", "cancelled"].map(status => ({
        ...pendingReview, pending: false, review_until: null, id: status, matter: "Matter " + status, status,
    }));
    mocks.read.mockResolvedValue({ ...empty, pending: [pendingReview, memo], pending_count: 13,
        recent: [memo, pendingReview, ...history] });
    render(<AgentWorkspacePage />);
    const inbox = within(screen.getByRole("region", { name: "Agent Inbox" }));
    expect(await inbox.findByText("Showing 6 of 6 loaded runs.")).toBeVisible();
    const decisions = inbox.getAllByRole("link", { name: /Review decision/ });
    expect(decisions).toHaveLength(2);
    expect(decisions[0]).toHaveAttribute("href", "/projects/a/agents?notice=r1&product=draft&version=v1");
    expect(decisions[1]).toHaveAttribute("href", "/projects/a/agents?run=m");
    const filter = inbox.getByRole("combobox");
    fireEvent.change(filter, { target: { value: "Pending approvals" } });
    fireEvent.change(inbox.getByRole("searchbox"), { target: { value: "MEMO" } });
    expect(inbox.getByText("Showing 1 of 13 pending decisions.")).toBeVisible();
    fireEvent.click(inbox.getByText("Clear filters"));
    for (const [value, status] of [["Completed", "completed"], ["In progress", "running"],
        ["Needs attention", "failed"], ["History", "cancelled"]]) {
        fireEvent.change(filter, { target: { value } });
        expect(inbox.getAllByRole("link", { name: /Open run/ })).toHaveLength(1);
        expect(inbox.getByText("Matter " + status)).toBeVisible();
    }
    expect(inbox.getByText("Browse full history by Matter")).toHaveAttribute("href", "/agents?view=overview");
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.write).not.toHaveBeenCalled();
});

it("removes private inbox rows after a failed refresh and recovers on reconnect", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.read.mockResolvedValueOnce({ ...empty, pending: [pendingReview], pending_count: 1 })
        .mockRejectedValueOnce(new Error("offline"));
    render(<AgentWorkspacePage />);
    await screen.findByText("Alder");
    fireEvent.click(screen.getByText("Refresh activity"));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText("Alder")).toBeNull();
    fireEvent(window, new Event("online"));
    expect(await screen.findByText(/No activity yet/)).toBeVisible();
    fireEvent.click(screen.getByText("New task"));
    expect(mocks.push).toHaveBeenCalledWith("/agents?view=overview");
});

it("ignores late inbox results across account and workspace changes", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    let finish!: (value: unknown) => void;
    mocks.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const view = render(<AgentWorkspacePage />);
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "private" } });
    mocks.account.mockReturnValue("another");
    view.rerender(<AgentWorkspacePage />);
    expect(await screen.findByText(/No activity yet/)).toBeVisible();
    await act(async () => finish({ ...empty, recent: [pendingReview] }));
    expect(screen.queryByText("Alder")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    mocks.workspace.mockReturnValue("different");
    view.rerender(<AgentWorkspacePage />);
    expect(await screen.findByText(/No activity yet/)).toBeVisible();
    expect(mocks.read).toHaveBeenLastCalledWith("different", expect.any(AbortSignal));
});

it("reconciles an expiring decision with the service without losing the inbox search", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    vi.useFakeTimers();
    try {
        const review = { ...pendingReview, review_until: new Date(Date.now() + 10000).toISOString() };
        mocks.read.mockResolvedValueOnce({ ...empty, pending: [review], pending_count: 1 })
            .mockResolvedValueOnce({ ...empty, recent: [{ ...review, pending: false }] });
        await act(async () => { render(<AgentWorkspacePage />); });
        const search = screen.getByRole("searchbox");
        fireEvent.change(search, { target: { value: "Alder" } });
        expect(screen.getByRole("link", { name: /Review decision/ })).toBeVisible();
        await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
        expect(screen.queryByRole("link", { name: /Review decision/ })).toBeNull();
        expect(screen.getByRole("link", { name: /Review closed/ })).toBeVisible();
        expect(search).toHaveValue("Alder");
        expect(mocks.write).not.toHaveBeenCalled();
    } finally {
        vi.useRealTimers();
    }
});

it("keeps installed agents, current presets and authorized run links aligned in both directory layouts", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "mine");
    mocks.read.mockResolvedValue({ ...empty, installed: ["research-ai@1", "contract-notice@1"],
        memo_project: "pilot/alpha", versions: [{ name: "Supplier notice", revision: 4 }],
        recent: [pendingReview, { ...pendingReview, agent: "memo", project_id: "wrong", matter: "Other pilot" }] });
    render(<AgentWorkspacePage />);
    const config = within(await screen.findByRole("group", { name: "Agent directory display" }));
    const titles = () => screen.getAllByRole("article").map(el => within(el).getByRole("heading").textContent);
    expect(titles()).toEqual(["Contract Review", "Research Memo"]);
    expect(config.getByText("Cards")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(config.getByText("Name A–Z"));
    expect(titles()).toEqual(["Research Memo", "Contract Review"]);
    fireEvent.click(config.getByText("List"));
    expect(titles()).toEqual(["Research Memo", "Contract Review"]);
    expect(screen.getByText("Open Research Memo")).toHaveAttribute("href", "/projects/pilot%2Falpha/agents?starter=memo");
    expect(screen.queryByText(/Other pilot/)).toBeNull();
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "SUPPLIERnotice" } });
    expect(titles()).toEqual(["Contract Review"]);
    expect(screen.getByText("Version 4 · Supplier notice")).toBeVisible();
    expect(screen.getByText("Configure preset")).toHaveAttribute("href", "/agents?view=builder");
    expect(screen.getByRole("link", { name: /Latest Contract Review/ })).toHaveAttribute("href",
        "/projects/a/agents?notice=r1&product=draft&version=v1");
    fireEvent.change(search, { target: { value: "absent" } });
    expect(screen.getByText("No matching agents or skills.")).toBeVisible();
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("List")).toHaveAttribute("aria-pressed", "true");
    expect(titles()).toEqual(["Research Memo", "Contract Review"]);
    expect(mocks.write).not.toHaveBeenCalled();
});

it("excludes ineligible installations and clears directory data when the workspace changes", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "mine");
    mocks.read.mockResolvedValueOnce({ ...installed, installed: ["contract-notice@1", "research-ai@1"], draft: builderDraft });
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByText("Private draft · Supplier")).toBeVisible();
    expect(screen.queryByText("Research Memo")).toBeNull();
    expect(screen.queryByText("Name A–Z")).toBeNull();
    mocks.workspace.mockReturnValue("personal");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.queryByText(/Supplier/)).toBeNull();
    expect(await screen.findByText("No installed agents yet.")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Agent directory display" })).toBeNull();
    expect(screen.getByText("Discover agents")).toHaveAttribute("href", "/lexhub");
});

it("keeps the directory controls out of default My Agents and LexHub", async () => {
    mocks.params.set("view", "mine");
    mocks.read.mockResolvedValue(installed);
    const view = render(<AgentWorkspacePage />);
    await screen.findByText("Configure preset");
    expect(screen.queryByRole("group", { name: "Agent directory display" })).toBeNull();
    view.unmount();
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "installed");
    render(<LexHubPage />);
    await screen.findByText("Remove");
    expect(screen.queryByRole("group", { name: "Agent directory display" })).toBeNull();
});

it.each([
    ["Flag supplier exceptions", "2", "findings-drafting@1", true],
    ["Draft wording for any excess", "1", "work-product-drafting@1", false],
    ["Compare every amendment", "0", "findings-drafting@1", true],
] as const)("previews %s locally and requires a separate apply action", async (title, days, drafting, comparison) => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue(installed);
    render(<AgentWorkspacePage />);
    fireEvent.change(await screen.findByLabelText("Minimum days above the ceiling"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Describe changes" }));
    const example = screen.getByRole("button", { name: new RegExp("^" + title) });
    const input = screen.getByLabelText("Describe a notice review");
    fireEvent.click(example);
    expect(input).toHaveFocus();
    expect(example).not.toBeInTheDocument();
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("9");
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    expect(screen.getByLabelText("Proposed minimum days above the limit")).toHaveValue(days);
    expect(screen.getByLabelText("Proposed drafting style")).toHaveValue(drafting);
    fireEvent.click(screen.getByRole("button", { name: "Cancel preview" }));
    expect(input).toHaveFocus();
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("9");
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(screen.getByRole("heading", { name: "Instructions" })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Test the example" })).toHaveAttribute("href", "/agents?view=builder&section=test");
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue(days);
    expect(screen.getByLabelText("Drafting specialist")).toHaveValue(drafting);
    expect(screen.getByRole("switch", { name: /Include change from/, hidden: true })).toHaveAttribute("aria-checked", String(comparison));
    expect(mocks.write).not.toHaveBeenCalled();
});

it("shows one Builder page at a time and keeps unsaved edits between them", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params = new URLSearchParams("view=builder");
    mocks.read.mockResolvedValue(installed);
    const view = render(<AgentWorkspacePage />);
    const open = (section: string) => {
        mocks.params = new URLSearchParams("view=builder&section=" + section);
        view.rerender(<AgentWorkspacePage />);
    };
    expect(await screen.findByRole("heading", { name: "Instructions" })).toBeVisible();
    const pages = within(screen.getByRole("group", { name: "Agent Builder" }));
    expect(pages.getAllByRole("link").map(el => [el.getAttribute("href"), el.textContent])).toEqual([
        ["/agents?view=builder&section=visual", "Visual Builder"], ["/agents?view=builder&section=instructions", "Instructions"], ["/agents?view=builder&section=knowledge", "Knowledge"],
        ["/agents?view=builder&section=skills", "Skills"], ["/agents?view=builder&section=tools", "Tools"], ["/agents?view=builder&section=guardrails", "Guardrails"],
        ["/agents?view=builder&section=test", "Test & Save"], ["/agents?view=builder&section=versions", "Versions"],
    ]);
    const current = () => [...screen.getByRole("navigation", { name: "Agents sections" }).querySelectorAll("[aria-current]")]
        .map(el => el.textContent);
    expect(current()).toEqual(["Instructions"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Preset name" }), { target: { value: "Supplier" } });
    expect(screen.queryByRole("textbox", { name: "Minimum days above the ceiling" })).toBeNull();

    open("guardrails");
    expect(current()).toEqual(["Guardrails"]);
    expect(screen.queryByRole("textbox", { name: "Preset name" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Minimum days above the ceiling" }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Maximum preparation attempts" }), { target: { value: "4" } });
    expect(screen.getByText("You decide what is shared")).toBeVisible();

    open("skills");
    fireEvent.change(screen.getByRole("combobox", { name: "Review specialist" }), { target: { value: "completeness-critic@1" } });

    open("knowledge");
    expect(within(screen.getByRole("region", { name: "Required evidence" })).getAllByText("Required")).toHaveLength(3);

    open("tools");
    expect(screen.getByRole("region", { name: "Completeness Review" })).toBeVisible();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    fireEvent.click(screen.getByRole("switch", { name: /Include change from/ }));
    expect(screen.getByRole("switch", { name: /Include change from/ })).toBeChecked();

    open("test");
    fireEvent.click(screen.getByRole("button", { name: "Test example" }));
    expect(mocks.write).toHaveBeenCalledWith("firm", expect.objectContaining({ action: "test", input: expect.objectContaining({
        name: "Supplier", minimum_days: 2, workflow: { instructions: "", team: { drafting: "work-product-drafting@1",
            critic: "completeness-critic@1", max_passes: 4, comparison: "notice-change@1" } },
    }) }));
});

it("edits a review from its steps on the canvas", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.params = new URLSearchParams("view=builder&section=visual");
    mocks.read.mockResolvedValue(installed);
    const view = render(<AgentWorkspacePage />);
    const canvas = within(await screen.findByRole("group", { name: "Contract Review steps" }));
    const steps = () => canvas.getAllByRole("button").filter(el => el.hasAttribute("aria-pressed"));
    expect(steps().map(el => el.querySelector("span > span")?.textContent)).toEqual(["Matter evidence", "Evidence Review",
        "Contract Review", "Report rule", "Work Product Drafting", "Term Review", "Your decision"]);
    expect(screen.getByText(/Test the example to see which path/)).toBeVisible();

    fireEvent.click(canvas.getByRole("button", { name: /Report rule/ }));
    const panel = within(screen.getByRole("region", { name: "Report rule" }));
    expect(panel.getByRole("heading")).toHaveFocus();
    fireEvent.change(panel.getByLabelText("Minimum days above the ceiling"), { target: { value: "2" } });
    expect(canvas.getByText("Under 2 days above limit")).toBeInTheDocument();
    fireEvent.change(panel.getByLabelText("Minimum days above the ceiling"), { target: { value: "0" } });
    expect(canvas.queryByText("No report")).toBeNull();
    fireEvent.change(panel.getByLabelText("Minimum days above the ceiling"), { target: { value: "2" } });

    fireEvent.click(canvas.getByRole("button", { name: /Term Review/ }));
    const critic = within(screen.getByRole("region", { name: "Term Review" }));
    expect(critic.queryByLabelText("Drafting specialist")).toBeNull();
    fireEvent.change(critic.getByLabelText("Review specialist"), { target: { value: "completeness-critic@1" } });
    expect(canvas.getByText("Schedule missing")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close step" }));
    expect(canvas.getByRole("button", { name: /Completeness Review/ })).toHaveFocus();
    expect(screen.queryByRole("region", { name: "Completeness Review" })).toBeNull();

    mocks.params = new URLSearchParams("view=builder&section=guardrails");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByLabelText("Minimum days above the ceiling")).toHaveValue("2");
    expect(mocks.write).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
});

it("links the test page to the settings that block it", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params = new URLSearchParams("view=builder&section=test");
    mocks.read.mockResolvedValue(installed);
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("link", { name: "Name the preset" })).toHaveAttribute("href", "/agents?view=builder&section=instructions");
    expect(screen.getByRole("button", { name: "Test example" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Minimum days above the ceiling"), { target: { value: "two" } });
    expect(screen.getByRole("link", { name: "Correct the minimum days" })).toHaveAttribute("href", "/agents?view=builder&section=guardrails");
});

it("falls back to Instructions, and lists no Builder pages before Contract Review is installed", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params = new URLSearchParams("view=builder&section=models");
    mocks.read.mockResolvedValueOnce(installed);
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByRole("heading", { name: "Instructions" })).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Builder page" }), { target: { value: "skills" } });
    expect(mocks.push).toHaveBeenCalledWith("/agents?view=builder&section=skills");
    view.unmount();
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("link", { name: "Open LexHub" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Agent Builder" })).toBeNull();
    expect(screen.getByRole("link", { name: "Agent Builder" })).toHaveAttribute("aria-current", "page");
});

it("protects an edited description and rejects unsupported instructions added to a suggestion", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue(installed);
    render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Describe changes" }));
    fireEvent.click(screen.getByRole("button", { name: /^Compare every amendment/ }));
    const input = screen.getByLabelText("Describe a notice review") as HTMLTextAreaElement;
    const edited = input.value + " Email the client.";
    fireEvent.change(input, { target: { value: edited } });
    fireEvent.click(screen.getByText("Hide description"));
    fireEvent.click(screen.getByText("Describe changes"));
    expect(input).toHaveValue(edited);
    expect(screen.queryByText("Flag supplier exceptions")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    expect(screen.getByText("Clarify your request")).toBeVisible();
    expect(screen.queryByText("Apply changes")).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
});

const allowed = { revision: 0, withdrawn: [], can_manage: true, history: [] };
const withPolicy = (policy: object, library: object = installed) => ({ ...library, policy: { ...allowed, ...policy } });

it("stages permission changes, saves them once with their revision and lists what changed", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "permissions");
    mocks.read.mockResolvedValue(withPolicy({}));
    render(<AgentWorkspacePage />);
    const nav = within(screen.getByRole("navigation", { name: "Agents sections" }));
    const findings = await screen.findByRole("switch", { name: "Allow Findings Drafting" });
    expect(nav.getByRole("link", { name: "Permissions" })).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("switch")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Save permissions" })).toBeDisabled();

    fireEvent.click(findings);
    expect(findings).not.toBeChecked();
    expect(screen.getByText(/^Withdraw Findings Drafting\. Reviews that use them stop/)).toBeVisible();
    fireEvent.click(screen.getByRole("switch", { name: "Allow Work Product Drafting" }));
    expect(screen.getByText("Contract Review cannot run without a drafting specialist.")).toBeVisible();
    fireEvent.click(screen.getByRole("switch", { name: "Allow Work Product Drafting" }));
    expect(mocks.write).not.toHaveBeenCalled();

    const history = [{ revision: 1, withdrawn: ["findings-drafting@1"], changed_at: "2026-12-29T10:00:00Z", changed_by: "admin@example.test" }];
    mocks.write.mockResolvedValue(withPolicy({ revision: 1, withdrawn: ["findings-drafting@1"], history }));
    fireEvent.click(screen.getByRole("button", { name: "Save permissions" }));
    expect(await screen.findByText("Permissions saved.")).toBeVisible();
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith("firm",
        { action: "policy", policy_revision: 0, withdrawn: ["findings-drafting@1"] });
    expect(screen.getByText("Withdrew Findings Drafting.")).toBeVisible();
    expect(screen.getByText(/admin@example.test/)).toBeVisible();
    expect(screen.getByRole("switch", { name: "Allow Findings Drafting" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: "Allow Findings Drafting" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("switch", { name: "Allow Findings Drafting" })).not.toBeChecked();
});

it("starts from the newer policy after another administrator changed it first", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "permissions");
    mocks.read.mockResolvedValueOnce(withPolicy({})).mockResolvedValue(withPolicy({ revision: 1, withdrawn: ["terms-critic@1"] }));
    mocks.write.mockRejectedValue(new NorthWritApiError({ message: "", status: 409 }));
    render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("switch", { name: "Allow Findings Drafting" }));
    fireEvent.click(screen.getByRole("button", { name: "Save permissions" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^(Refresh|Retry)/ }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Allow Term Review" })).not.toBeChecked());
    expect(screen.getByRole("switch", { name: "Allow Findings Drafting" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Save permissions" })).toBeDisabled();
});

it("shows members the permissions without controls, history or a menu entry", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "permissions");
    mocks.read.mockResolvedValue(withPolicy({ revision: 2, withdrawn: ["terms-critic@1"], can_manage: false, history: null }));
    render(<AgentWorkspacePage />);
    expect(await screen.findByText(/Only owners and administrators/)).toBeVisible();
    expect(screen.getAllByText("Allowed")).toHaveLength(5);
    expect(screen.getByText("Withdrawn")).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save permissions" })).toBeNull();
    expect(screen.queryByText("Recent changes")).toBeNull();
    expect(screen.queryByRole("link", { name: "Permissions" })).toBeNull();
});

it("keeps Permissions out of the original Agents navigation", async () => {
    mocks.params.set("view", "permissions");
    mocks.read.mockResolvedValue(withPolicy({}));
    render(<AgentWorkspacePage />);
    expect(await screen.findByRole("region", { name: "Workspace overview" })).toBeVisible();
    expect(screen.queryByText("Permissions")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
});

it("explains a withdrawn specialist in Builder and Legal Teams and offers the other one", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params = new URLSearchParams("view=teams");
    mocks.read.mockResolvedValue(withPolicy({ withdrawn: ["work-product-drafting@1"] }));
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByText(/withdrawn Work Product Drafting\. Choose another specialist before/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Choose a Matter" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "Purchase" })).toBeNull();
    view.unmount();

    mocks.params = new URLSearchParams("view=builder&section=skills");
    render(<AgentWorkspacePage />);
    const drafting = await screen.findByRole("combobox", { name: "Drafting specialist" });
    expect(within(drafting).getByRole("option", { name: "Work Product Drafting (withdrawn)" })).toBeDisabled();
    expect(screen.getByText(/withdrawn Work Product Drafting\. Choose another specialist\./)).toBeVisible();
    fireEvent.change(drafting, { target: { value: "findings-drafting@1" } });
    expect(screen.queryByText(/An administrator has withdrawn/)).toBeNull();
});

it("suspends, resumes, retires, restores and copies saved versions", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const version = (revision: number, state: string) => ({ id: "v" + revision, revision, state, name: "Preset " + revision,
        minimum_days: revision, created_at: "2026-12-29T10:00:00Z" });
    const library = { ...installed, versions: [version(3, "released"), version(2, "suspended"), version(1, "retired")],
        version_events: [{ id: 1, event: "rolled_back", revision: 3, source_revision: 1, reason: null, actor: "editor@example.test", at: "2026-12-29T10:00:00Z",
            test: null }] };
    mocks.read.mockResolvedValue(library);
    mocks.write.mockResolvedValue(library);
    mocks.params = new URLSearchParams("view=builder&section=versions");
    render(<AgentWorkspacePage />);
    const list = within(await screen.findByRole("list", { name: "Versions" }));
    expect(list.getAllByRole("button").map(el => el.getAttribute("aria-label"))).toEqual([
        "Suspend version 3", "Retire version 3", "Copy version 3 to a new draft",
        "Resume version 2", "Retire version 2", "Copy version 2 to a new draft",
        "Restore version 1 as a new version", "Copy version 1 to a new draft"]);
    expect(screen.getByText("Version 3 restored from version 1")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Suspend version 3" }));
    const reason = screen.getByRole("textbox", { name: "Reason" });
    expect(reason).toHaveFocus();
    expect(screen.getByRole("button", { name: "Suspend version" })).toBeDisabled();
    fireEvent.change(reason, { target: { value: " Wrong ceiling " } });
    fireEvent.click(screen.getByRole("button", { name: "Suspend version" }));
    expect(await screen.findByText("Version suspended.")).toBeVisible();
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "suspend", preset_id: "v3", reason: "Wrong ceiling" });

    fireEvent.click(await screen.findByRole("button", { name: "Retire version 2" }));
    expect(screen.getByText(/cannot be undone/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retire version" }));
    await screen.findByText("Version retired.");
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "retire", preset_id: "v2" });

    fireEvent.click(await screen.findByRole("button", { name: "Copy version 1 to a new draft" }));
    await screen.findByText("Copied to a new private draft.");
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "clone", revision: 3, preset_id: "v1" });
});

it("keeps stopping a version possible while a draft is open", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const versions = [2, 1].map(revision => ({ id: "v" + revision, revision, name: "Preset", minimum_days: 1 }));
    mocks.read.mockResolvedValue({ ...installed, versions });
    mocks.params = new URLSearchParams("view=builder&section=guardrails");
    const view = render(<AgentWorkspacePage />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Minimum days above the ceiling" }), { target: { value: "5" } });
    mocks.params = new URLSearchParams("view=builder&section=versions");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("button", { name: "Suspend version 2" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Restore version 1 as a new version" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copy version 1 to a new draft" })).toBeDisabled();
    expect(screen.getByText(/Save or discard your changes/)).toBeVisible();

    // Another tab saved a draft meanwhile. Stopping a version keeps this tab's edits and its old draft reference.
    mocks.write.mockResolvedValue({ ...installed, versions, draft: { id: "other", name: "Other", minimum_days: 9, workflow: { instructions: "",
        team: { drafting: "findings-drafting@1", critic: "terms-critic@1", max_passes: 1 } }, sample: { original: 30, amended: 47, ceiling: 45, missing_schedule: false }, result: null } });
    fireEvent.click(screen.getByRole("button", { name: "Suspend version 2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: "Wrong limit" } });
    fireEvent.click(screen.getByRole("button", { name: "Suspend version" }));
    expect(await screen.findByText("Version suspended.")).toBeVisible();
    mocks.params = new URLSearchParams("view=builder&section=test");
    view.rerender(<AgentWorkspacePage />);
    fireEvent.click(screen.getByRole("button", { name: "Test example" }));
    expect(mocks.write).toHaveBeenLastCalledWith("firm", expect.objectContaining({ action: "test", draft_id: null,
        input: expect.objectContaining({ minimum_days: 5 }) }));
});

const sharedTeam = { drafting: "findings-drafting@1", critic: "terms-critic@1", max_passes: 2 };
const release = (id: string, fields = {}) => ({ id, revision: 1, name: "Supplier check", summary: "Checks supplier notice periods", minimum_days: 2,
    team: sharedTeam, author: "author@example.test", state: "submitted", reason: null, submitted_at: "2026-12-29T10:00:00Z", decided_at: null, decided_by: null, ...fields });

it("shares a saved version for approval and shows what happened to it", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const versions = [3, 2, 1].map(revision => ({ id: "v" + revision, revision, name: "Preset " + revision, minimum_days: 1, shared: revision === 1,
        workflow: { instructions: "", team: sharedTeam } }));
    const firm = { listings: [], reviews: null, mine: [release("r1", { version: 2, state: "approved" })] };
    mocks.read.mockResolvedValue({ ...installed, versions, firm });
    mocks.params = new URLSearchParams("view=builder&section=versions");
    render(<AgentWorkspacePage />);
    await screen.findByRole("list", { name: "Versions" });
    // Version 2 is already approved and version 1 came from a colleague.
    expect(screen.getAllByRole("button", { name: /^Share / }).map(el => el.getAttribute("aria-label"))).toEqual(["Share version 3 with your firm"]);
    expect(screen.getByText("From your firm")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Share version 3 with your firm" }));
    expect(screen.getByText(/Colleagues see its name, “Preset 3”/)).toBeVisible();
    const field = screen.getByRole("textbox", { name: "What it is for" });
    fireEvent.change(field, { target: { value: " short " } });
    expect(screen.getByRole("button", { name: "Send for approval" })).toBeDisabled();
    fireEvent.change(field, { target: { value: " Checks supplier notice " } });
    mocks.write.mockResolvedValue({ ...installed, versions, firm: { ...firm, mine: [release("r2", { version: 3, revision: 2 }), ...firm.mine] } });
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(await screen.findByText("Sent to an administrator for approval.")).toBeVisible();
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "submit", preset_id: "v3", summary: "Checks supplier notice" });
    const mine = within(screen.getByRole("region", { name: "Shared with your firm" }));
    expect(mine.getByText("Waiting for approval")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Share / })).toBeNull();
    fireEvent.click(mine.getByRole("button", { name: "Cancel sharing release 2" }));
    await waitFor(() => expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "cancel_release", release_id: "r2" }));
});

it("lets an administrator approve, send back or withdraw a shared setup", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const library = (state: string) => ({ ...installed, policy: { revision: 0, withdrawn: [], can_manage: true, history: [] },
        firm: { listings: [], mine: [], reviews: [release("r2", { state }), release("r1", { state: "approved", name: "Lease check" })] } });
    mocks.read.mockResolvedValue(library("submitted"));
    mocks.write.mockResolvedValue(library("rejected"));
    mocks.params = new URLSearchParams("view=permissions");
    render(<AgentWorkspacePage />);
    const setups = within(await screen.findByRole("region", { name: "Shared setups" }));
    expect(screen.getByRole("link", { name: /^Permissions/ })).toHaveAccessibleDescription("1 pending");
    fireEvent.click(setups.getByRole("button", { name: "Send back Supplier check" }));
    const send = setups.getByRole("button", { name: "Send back" });
    expect(send).toBeDisabled();
    fireEvent.change(setups.getByRole("textbox", { name: "What needs to change" }), { target: { value: "Explain the limit" } });
    fireEvent.click(send);
    await screen.findByText("Decision saved.");
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "decide", release_id: "r2", decision: "reject", reason: "Explain the limit" });
    // The row is decided, so neither form stays open on it.
    const decided = within(screen.getByRole("region", { name: "Shared setups" }));
    expect(decided.queryByRole("textbox")).toBeNull();
    fireEvent.click(decided.getByRole("button", { name: "Withdraw Lease check release 1" }));
    expect(decided.getByText(/cannot be undone/)).toBeVisible();
    fireEvent.change(decided.getByRole("textbox", { name: "Reason" }), { target: { value: "Replaced" } });
    fireEvent.click(decided.getByRole("button", { name: "Withdraw setup" }));
    await waitFor(() => expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "withdraw_release", release_id: "r1", reason: "Replaced" }));
});

it("offers approved setups from the firm in My Agents and LexHub", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
    const listings = [release("r1", { listing_id: "l1", mine: false, adopted: null }),
        release("r2", { listing_id: "l2", name: "Lease check", revision: 2, mine: false, adopted: { version: 1, release: 1 } }),
        release("r3", { listing_id: "l3", name: "NDA check", mine: true, adopted: null })];
    const library = { ...installed, versions: [{ id: "v1", revision: 1, name: "Preset", minimum_days: 1, shared: true }], firm: { listings, mine: [], reviews: null } };
    mocks.read.mockResolvedValue(library);
    mocks.write.mockResolvedValue(library);
    mocks.params = new URLSearchParams("view=mine");
    const view = render(<AgentWorkspacePage />);
    const firm = within(await screen.findByRole("region", { name: "From your firm" }));
    expect(firm.getAllByRole("button").map(el => el.getAttribute("aria-label"))).toEqual(["Use Supplier check", "Update Lease check"]);
    expect(firm.getByText("Shared by you")).toBeVisible();
    fireEvent.click(firm.getByRole("button", { name: "Use Supplier check" }));
    expect(await screen.findByText(/Saved as your next version/)).toBeVisible();
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "adopt", revision: 1, release_id: "r1" });
    view.unmount();

    // A withdrawn part or a missing installation leaves the listing readable but unusable.
    mocks.params = new URLSearchParams();
    mocks.read.mockResolvedValue({ ...library, installed: [], policy: { revision: 1, withdrawn: ["terms-critic@1"], can_manage: false, history: null } });
    render(<LexHubPage />);
    const shop = within(await screen.findByRole("region", { name: "From your firm" }));
    for (const button of shop.getAllByRole("button")) expect(button).toBeDisabled();
    expect(screen.getByText(/Add Contract Review to My Agents/)).toBeVisible();
});

const scheduleRow = (fields = {}) => ({ source_run: "s1", revision: 2, frequency: "weekly", time: "09:00", day: 5, time_zone: "America/Toronto",
    next_at: "2027-01-08T14:00:00Z", paused: null, matter: "Purchase", project_id: "a", task: "Notice check", events: [], ...fields });

it("schedules an enabled setup in a named time zone", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.schedules.mockResolvedValue({ schedules: [], setups: [{ source_run: "s1", task: "Notice check", matter: "Purchase" }] });
    mocks.schedule.mockResolvedValue({ schedules: [scheduleRow()], setups: [] });
    mocks.params = new URLSearchParams("view=runs");
    render(<AgentWorkspacePage />);
    const panel = within(await screen.findByRole("region", { name: "Schedules" }));
    fireEvent.click(await panel.findByRole("button", { name: "Add schedule" }));
    expect(panel.queryByRole("combobox", { name: "Weekday" })).toBeNull();
    fireEvent.change(panel.getByRole("combobox", { name: "Frequency" }), { target: { value: "weekly" } });
    fireEvent.change(panel.getByRole("combobox", { name: "Weekday" }), { target: { value: "5" } });
    fireEvent.change(panel.getByRole("combobox", { name: "Time zone" }), { target: { value: "America/Toronto" } });
    fireEvent.change(panel.getByLabelText("Time"), { target: { value: "" } });
    expect(panel.getByRole("button", { name: "Save schedule" })).toBeDisabled();
    fireEvent.change(panel.getByLabelText("Time"), { target: { value: "09:00" } });
    fireEvent.click(panel.getByRole("button", { name: "Save schedule" }));
    expect(await panel.findByText("Schedule saved.")).toBeVisible();
    expect(mocks.schedule).toHaveBeenLastCalledWith("firm", { action: "save", source_run: "s1", revision: 0, frequency: "weekly", day: 5,
        time: "09:00", time_zone: "America/Toronto" });
    const row = within(panel.getByRole("listitem", { name: "Purchase · Notice check" }));
    expect(row.getByText("Every Friday at 09:00 · America/Toronto")).toBeVisible();
    // The zone's own clock, whatever the reader's zone is.
    expect(row.getByText(/Jan 8, 2027/)).toHaveTextContent(/9:00.AM/);
    fireEvent.click(row.getByRole("button", { name: /^Pause/ }));
    await waitFor(() => expect(mocks.schedule).toHaveBeenLastCalledWith("firm", { action: "pause", source_run: "s1", revision: 2 }));
});

it("reloads schedules when a review starts, not on every activity poll", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const run = (id: string) => ({ id, project_id: "a", matter: "Purchase", created_at: "2026-12-29T10:00:00Z", status: "running",
        pending: false, review_until: null, agent: "contract", product_id: "p1", version_id: "v1" });
    mocks.read.mockImplementation(async () => ({ ...installed, recent: [run("r1")] }));
    mocks.params = new URLSearchParams("view=runs");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
        render(<AgentWorkspacePage />);
        await screen.findByText("Showing 1 of 1 recent runs.");
        for (let i = 0; i < 2; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10500); });
        expect(mocks.read.mock.calls.length).toBeGreaterThan(2);
        expect(mocks.schedules).toHaveBeenCalledOnce();
        mocks.read.mockImplementation(async () => ({ ...installed, recent: [run("r2"), run("r1")] }));
        await act(async () => { await vi.advanceTimersByTimeAsync(10500); });
        expect(mocks.schedules).toHaveBeenCalledTimes(2);
    } finally {
        vi.useRealTimers();
    }
});

it("says why a schedule stopped, links its reviews and asks before deleting", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.read.mockResolvedValue({ ...installed, schedules_stopped: 2 });
    mocks.schedules.mockResolvedValue({ setups: [], schedules: [
        scheduleRow({ paused: "evidence_changed", next_at: null, events: [
            { id: 2, event: "stopped", due_at: "2027-01-08T14:00:00Z", reason: "evidence_changed", at: "2027-01-08T14:00:05Z", run: null },
            { id: 1, event: "started", due_at: "2027-01-01T14:00:00Z", reason: null, at: "2027-01-01T14:00:05Z",
                run: { id: "r1", product_id: "p1", version_id: "v1", status: "completed" } }] }),
        scheduleRow({ source_run: "s2", paused: "access", next_at: null, matter: null, project_id: null, task: null })] });
    mocks.schedule.mockRejectedValue(new Error("changed"));
    mocks.params = new URLSearchParams("view=runs");
    render(<AgentWorkspacePage />);
    const row = within(await screen.findByRole("listitem", { name: "Purchase · Notice check" }));
    expect(screen.getByRole("link", { name: /Tasks & Runs/ })).toHaveAccessibleDescription("2 stopped");
    expect(row.getByText(/playbook changed/)).toBeVisible();
    expect(row.getByRole("link", { name: "Open run", hidden: true })).toHaveAttribute("href", "/projects/a/agents?notice=r1&product=p1&version=v1");
    // Without access to the Matter it can only be deleted.
    const lost = within(screen.getByRole("listitem", { name: "A Matter you can no longer edit" }));
    expect(lost.getAllByRole("button").map(el => el.textContent)).toEqual(["Delete"]);
    fireEvent.click(lost.getByRole("button"));
    expect(mocks.schedule).not.toHaveBeenCalled();
    fireEvent.click(lost.getByRole("button", { name: "Confirm delete" }));
    expect(await screen.findByRole("button", { name: "Reload schedules" })).toBeVisible();
    expect(mocks.schedule).toHaveBeenCalledExactlyOnceWith("firm", { action: "delete", source_run: "s2", revision: 2 });
});

it("compares two versions on the same examples and marks the differences", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const versions = [3, 2, 1].map(revision => ({ id: "v" + revision, revision, name: "Preset", minimum_days: revision,
        runs: { started: revision - 1, prepared: 1, rejected: revision - 2 } }));
    const examples = [{ id: "above", original: 30, amended: 47, ceiling: 45, missing_schedule: false },
        { id: "at_limit", original: 30, amended: 45, ceiling: 45, missing_schedule: false }];
    const result = (preset_id: string, status: string) => ({ preset_id, at: "2026-12-29T10:00:00Z", results: [
        { id: "above", status, excess: 2, delta: 17 }, { id: "at_limit", status: "below_minimum", excess: 0, delta: 15 }] });
    mocks.read.mockResolvedValue({ ...installed, versions, examples, evaluations: [] });
    mocks.write.mockResolvedValue({ ...installed, versions, examples, evaluations: [result("v3", "below_minimum"), result("v1", "passed")] });
    mocks.params = new URLSearchParams("view=builder&section=versions");
    render(<AgentWorkspacePage />);
    const compare = within(await screen.findByRole("region", { name: "Compare versions" }));
    expect(compare.queryByRole("table")).toBeNull();
    expect(screen.getByText(/2 reviews started, 1 prepared a report, 1 stopped by a check/)).toBeVisible();
    fireEvent.change(compare.getByRole("combobox", { name: "First version" }), { target: { value: "v3" } });
    expect(compare.getByRole("button", { name: "Compare" })).toBeDisabled();
    fireEvent.change(compare.getByRole("combobox", { name: "First version" }), { target: { value: "v1" } });
    fireEvent.click(compare.getByRole("button", { name: "Compare" }));
    expect(await screen.findByText("1 of 2 examples have a different result.")).toBeVisible();
    expect(mocks.write).toHaveBeenLastCalledWith("firm", { action: "evaluate", preset_ids: ["v1", "v3"] });
    const rows = compare.getAllByRole("row").map(row => row.textContent);
    expect(rows[0]).toBe("ExampleVersion 1Version 3");
    expect(rows[1]).toContain("Prepares a report · +17 days from original");
    expect(rows[1]).toContain("No report, below the minimumDifferent");
    expect(rows[2]).not.toContain("Different");
});

it("lets an editor turn off a withdrawn tool but not turn it back on", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    const team = { drafting: "findings-drafting@1", critic: "terms-critic@1", max_passes: 2, comparison: "notice-change@1" };
    const versions = [{ id: "v1", name: "Supplier", minimum_days: 1, revision: 1, workflow: { instructions: "", team } }];
    mocks.read.mockResolvedValue(withPolicy({ withdrawn: ["notice-change@1"] }, { ...installed, versions }));
    mocks.params = new URLSearchParams("view=builder&section=test");
    const view = render(<AgentWorkspacePage />);
    expect(await screen.findByRole("link", { name: "Turn it off in Tools" })).toHaveAttribute("href", "/agents?view=builder&section=tools");
    expect(screen.getByRole("button", { name: "Test example" })).toBeDisabled();
    mocks.params = new URLSearchParams("view=builder&section=tools");
    view.rerender(<AgentWorkspacePage />);
    const tool = screen.getByRole("switch", { name: /Include change from/ });
    fireEvent.click(tool);
    expect(tool).not.toBeChecked();
    expect(tool).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();
    mocks.params = new URLSearchParams("view=builder&section=test");
    view.rerender(<AgentWorkspacePage />);
    expect(screen.getByRole("button", { name: "Test example" })).toBeEnabled();
});

it("says Contract Review still runs when only a tool is withdrawn", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENT_INBOX", "1");
    mocks.params.set("view", "permissions");
    mocks.read.mockResolvedValue(withPolicy({}));
    render(<AgentWorkspacePage />);
    fireEvent.click(await screen.findByRole("switch", { name: "Allow Change from the original period" }));
    expect(screen.getByText(/^Withdraw Change from the original period\./)).toBeVisible();
    expect(screen.queryByText(/cannot run without|No one can start/)).toBeNull();
});

it("keeps Builder edits when a specialist is withdrawn during a test", async () => {
    mocks.params.set("view", "builder");
    mocks.read.mockResolvedValue(installed);
    render(<AgentWorkspacePage />);
    const name = await screen.findByLabelText("Preset name");
    fireEvent.change(name, { target: { value: "Supplier notice" } });
    mocks.write.mockRejectedValue(new NorthWritApiError({ message: "", status: 403, code: "agent_withdrawn" }));
    fireEvent.click(screen.getByRole("button", { name: "Test example" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(name).toBeVisible();
    expect(name).toHaveValue("Supplier notice");
    expect(mocks.read).toHaveBeenCalledOnce();
});

it("says when Contract Review is withdrawn and stops LexHub from adding it", async () => {
    mocks.read.mockResolvedValue(withPolicy({ withdrawn: ["notice-report@1"], can_manage: false, history: null }, empty));
    vi.stubEnv("NEXT_PUBLIC_LEXHUB_CATALOG", "1");
    render(<LexHubPage />);
    expect(await screen.findByRole("note")).toHaveTextContent("An administrator has withdrawn Contract Review");
    expect(screen.getByRole("button", { name: "Add to My Agents · Contract Review" })).toBeDisabled();
});
