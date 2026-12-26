import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProjectAgents } from "./ProjectAgents";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const workspace = vi.hoisted(() => ({
    projectId: "a", project: { id: "a", research_drafting_enabled: true }, projectLoading: false, canDo: vi.fn(),
}));
vi.mock("./ProjectWorkspace", () => ({ ProjectSectionToolbar: () => null, useProjectWorkspace: () => workspace }));
vi.mock("./AgentBuilder", () => ({ AgentBuilder: () => null }));
vi.mock("./MemoAgent", () => ({
    MemoAgent: ({ projectId, id, agents }: { projectId: string; id: string; agents: boolean }) =>
        agents ? <p>{projectId} / {id}</p> : null,
}));

it("keeps a run out of the workspace until the right Matter, reviewer and current role are loaded", () => {
    workspace.canDo.mockReturnValue(true);
    workspace.projectLoading = true;
    const view = render(<ProjectAgents runId="memo" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    workspace.projectLoading = false;
    for (const [id, enabled, editor] of [["other", true, true], ["a", false, true], ["a", true, false]] as const) {
        workspace.project = { id, research_drafting_enabled: enabled };
        workspace.canDo.mockReturnValue(editor);
        view.rerender(<ProjectAgents runId="memo" />);
        expect(screen.getByRole("status")).toHaveTextContent("No agents");
        expect(screen.queryByText("a / memo")).not.toBeInTheDocument();
    }
    workspace.canDo.mockReturnValue(true);
    view.rerender(<ProjectAgents runId="memo" />);
    expect(screen.getByText("a / memo")).toBeVisible();
});

it("offers only permitted starters and their matching skills without starting a run", () => {
    workspace.projectLoading = false;
    workspace.canDo.mockReturnValue(true);
    workspace.project = { id: "a", research_drafting_enabled: false };
    const view = render(<ProjectAgents view="catalog" />);
    expect(screen.getByText("NorthWrit Official · contract-notice@1")).toBeVisible();
    expect(screen.getByRole("link", { name: "Start Contract Review" })).toHaveAttribute("href", "/projects/a/drafts?intake=notice");
    expect(screen.queryByText("Research Memo")).not.toBeInTheDocument();
    view.rerender(<ProjectAgents starter="memo" />);
    expect(screen.getByRole("status")).toHaveTextContent("No agents");
    workspace.project.research_drafting_enabled = true;
    view.rerender(<ProjectAgents view="skills" />);
    expect(screen.getByText("NorthWrit Official · research-ai@1")).toBeVisible();
    expect(screen.getByText(/notice-report@1/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Use in Research Memo" })).toHaveAttribute("href", "/projects/a/agents?starter=memo");
    workspace.canDo.mockReturnValue(false);
    view.rerender(<ProjectAgents view="catalog" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
