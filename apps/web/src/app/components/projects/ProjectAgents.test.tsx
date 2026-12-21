import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProjectAgents } from "./ProjectAgents";

const workspace = vi.hoisted(() => ({
    projectId: "a", project: { id: "a", research_drafting_enabled: true }, projectLoading: false, canDo: vi.fn(),
}));
vi.mock("./ProjectWorkspace", () => ({ ProjectSectionToolbar: () => null, useProjectWorkspace: () => workspace }));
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
