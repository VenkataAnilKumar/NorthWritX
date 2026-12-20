import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { WorkProductReadResponse } from "@northwrit/contracts";
import { NoticeIntakeLink, NoticeIntakePlan } from "./NoticeIntake";

const draft = {
    evidence_status: "current",
    version: { title: "Supplier agreement", revision: 3, sources: [{}, {}] },
} as WorkProductReadResponse;
const plan = { matter: "Matter A", selected: draft, historical: false, dirty: false, failed: false };

it("links to a guided task in one Matter without carrying document or chat text", () => {
    render(<NoticeIntakeLink projectId="matter/a" />);
    expect(screen.getByRole("link", { name: "Contract Intake & Review" }))
        .toHaveAttribute("href", "/projects/matter%2Fa/drafts?intake=notice");
});

it.each([
    [{ selected: null }, "Choose a saved draft"],
    [{ dirty: true }, "Save your changes"],
    [{ historical: true }, "Open the current revision"],
    [{ selected: { ...draft, evidence_status: "changed_or_unavailable" as const } }, "Resolve the unavailable sources"],
    [{ selected: { ...draft, version: { ...draft.version, sources: draft.version.sources.slice(0, 0) } } }, "Attach the agreement and amendment"],
    [{}, "Select the governing amendment"],
] as const)("explains the next action for %o", (change, expected) => {
    render(<NoticeIntakePlan {...plan} {...change} />);
    expect(screen.getByRole("status")).toHaveTextContent(expected);
});

it("does not keep a failed draft's title in the handoff plan", () => {
    const view = render(<NoticeIntakePlan {...plan} />);
    expect(screen.getByText(/Matter A · Supplier agreement · Revision 3/)).toBeVisible();
    view.rerender(<NoticeIntakePlan {...plan} failed />);
    expect(screen.queryByText(/Supplier agreement/)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Reload the draft");
});
