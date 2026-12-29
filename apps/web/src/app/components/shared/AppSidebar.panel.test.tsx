import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidebarContext } from "@/app/contexts/SidebarContext";
import ProfileNav from "@/app/components/agents/lobehub/AgentSidebar/ProfileNav";
import NavPanelPortal from "@/app/components/agents/lobehub/NavPanel/NavPanelPortal";
import { AppSidebar } from "./AppSidebar";

const mocks = vi.hoisted(() => ({ pathname: "/assistant", setSidebarOpen: vi.fn() }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    usePathname: () => mocks.pathname,
}));
vi.mock("next/image", () => ({ default: () => <span aria-hidden="true" /> }));
vi.mock("@/app/lib/northwritApi", () => ({ listProjectsPage: vi.fn().mockResolvedValue([]) }));
vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({ user: { id: "sidebar-user", email: "alice@example.com" }, signOut: vi.fn() }),
}));
vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({ profile: { displayName: "Alice", tier: "Free" } }),
}));
vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    useChatHistoryContext: () => ({
        chats: [], loadingMoreChats: false, loadMoreChats: vi.fn(), setCurrentChatId: vi.fn(),
    }),
}));

const labels = { inbox: "Agent Inbox", mine: "My Agents", builder: "Agent Builder", teams: "Legal Teams",
    runs: "Tasks & Runs", approvals: "Approvals", permissions: "Permissions", resources: "Resources" };
const sections = <ProfileNav active="mine" labels={labels} manage pendingCount={2} />;

/** Stands in for the router: "Open" shows the Agents page and "Leave" closes it. */
function App({ isOpen = true, agents = false }: { isOpen?: boolean; agents?: boolean }) {
    const [onAgents, setOnAgents] = useState(agents);
    const go = (next: boolean) => () => {
        mocks.pathname = next ? "/agents" : "/assistant";
        setOnAgents(next);
    };
    return (
        <SidebarContext.Provider value={{ setSidebarOpen: mocks.setSidebarOpen }}>
            <AppSidebar isOpen={isOpen} onToggle={vi.fn()} />
            {onAgents && <NavPanelPortal title="Agents">{sections}</NavPanelPortal>}
            <button onClick={go(true)}>Open</button>
            <button onClick={go(false)}>Leave</button>
        </SidebarContext.Provider>
    );
}

const width = window.innerWidth;
beforeEach(() => {
    mocks.pathname = "/assistant";
    mocks.setSidebarOpen.mockClear();
});
afterEach(() => { window.innerWidth = width; });

it("shows one menu at a time and keeps the account button", async () => {
    render(<App />);
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeVisible();
    fireEvent.click(screen.getByText("Open"));
    expect(screen.getByRole("navigation", { name: "Agents sections" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to main menu" })).toHaveAttribute("href", "/assistant");
    expect(screen.getByRole("button", { name: /Account menu/ })).toBeVisible();
    fireEvent.click(screen.getByText("Leave"));
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Agents sections" })).not.toBeInTheDocument();
});

it("keeps keyboard focus in the sidebar when the menu is swapped", async () => {
    render(<App />);
    (await screen.findByRole("button", { name: "Agents" })).focus();
    fireEvent.click(screen.getByText("Open"));
    expect(screen.getByRole("link", { name: "My Agents" })).toHaveFocus();
    // The router leaves the page after the back link is followed.
    const back = screen.getByRole("link", { name: "Back to main menu" });
    back.addEventListener("click", event => event.preventDefault());
    await userEvent.click(back);
    fireEvent.click(screen.getByText("Leave"));
    expect(screen.getByRole("button", { name: "Assistant" })).toHaveFocus();
});

it("does not take focus when the Agents page is opened directly", () => {
    render(<App agents />);
    expect(screen.getByRole("navigation", { name: "Agents sections" })).toBeVisible();
    expect(document.body).toHaveFocus();
});

it("keeps every section and the way back in the collapsed rail", () => {
    render(<App agents isOpen={false} />);
    expect(screen.getAllByRole("link").map(el => el.getAttribute("title"))).toEqual(
        ["Back to main menu", ...Object.values(labels), "Settings"]);
    expect(screen.getByRole("link", { name: "Approvals" })).toHaveAccessibleDescription("2 pending");
});

it.each([[390, 1], [1440, 0]])("closes the sidebar after a choice only on a phone (%i)", (innerWidth, calls) => {
    window.innerWidth = innerWidth;
    render(<App agents />);
    const link = screen.getByRole("link", { name: "Agent Builder" });
    link.addEventListener("click", event => event.preventDefault());
    fireEvent.click(link);
    expect(mocks.setSidebarOpen).toHaveBeenCalledTimes(calls);
});
