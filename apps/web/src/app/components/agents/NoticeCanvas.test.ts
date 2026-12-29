import { expect, it } from "vitest";
import type { NoticeTeam } from "@northwrit/contracts";
import { noticeBlocks, noticePath } from "./NoticeCanvas";
import { layoutWorkflow } from "./sim/workflow-data";

const terms: NoticeTeam = { drafting: "work-product-drafting@1", critic: "terms-critic@1", max_passes: 3 };
const complete: NoticeTeam = { ...terms, critic: "completeness-critic@1" };
const rule = (days: string, team: NoticeTeam) => noticeBlocks({ days, team }).find(block => block.id === "rule")!.rows
    .map(row => row.title);
const path = (days: string, team: NoticeTeam, status: "passed" | "below_minimum" | "missing_schedule") =>
    noticePath(noticeBlocks({ days, team }), { status, excess: 2, delta: null }).at(-1);

it("lists only the stops the settings apply, in the server's order", () => {
    expect(rule("0", terms)).toEqual(["Always"]);
    expect(rule("1", terms)).toEqual(["Under 1 day above limit", "Otherwise"]);
    expect(rule("2", complete)).toEqual(["Schedule missing", "Under 2 days above limit", "Otherwise"]);
    expect(rule("two", terms)).toEqual(["Minimum days", "Otherwise"]);
    expect(noticeBlocks({ days: "0", team: terms }).some(block => block.id === "stopped")).toBe(false);
});

it("follows each test result to a line that is on the canvas", () => {
    expect(path("2", complete, "passed")).toBe("critic:next");
    expect(path("2", complete, "missing_schedule")).toBe("rule:0");
    expect(path("2", complete, "below_minimum")).toBe("rule:1");
    expect(path("2", terms, "below_minimum")).toBe("rule:0");
    expect(noticePath(noticeBlocks({ days: "2", team: terms }), false)).toEqual([]);
    const blocks = noticeBlocks({ days: "2", team: complete });
    const lines = layoutWorkflow(blocks).edges.map(edge => edge.id);
    for (const status of ["passed", "below_minimum", "missing_schedule"] as const)
        expect(lines).toEqual(expect.arrayContaining(noticePath(blocks, { status, excess: 2, delta: null })));
});
