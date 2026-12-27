import { expect, it } from "vitest";
import { noticeTaskExample, parseNoticeTask } from "./noticeProposal";

it("maps the complete notice request to three closed choices with the matching phrases", () => {
    expect(parseNoticeTask(noticeTaskExample)).toEqual({
        minimum: { value: 2, phrase: "Flag supplier notice periods at least two days above the playbook limit" },
        drafting: { value: "findings-drafting@1", phrase: "Show findings only" },
        comparison: { value: "notice-change@1", phrase: "Include the change from the original" },
        issues: [],
    });
});

it.each([
    ["one day", 1], ["1 day", 1], ["TEn days", 10], ["999 days", 999],
] as const)("understands a whole minimum of %s", (amount, expected) => {
    const phrase = "At LEAST  " + amount + " above the playbook limit";
    expect(parseNoticeTask("  " + phrase + ". ")).toEqual({ minimum: { value: expected, phrase }, issues: [] });
});

it("reserves zero for the explicit always-prepare choice and leaves comparison unspecified", () => {
    const result = parseNoticeTask("Suggest wording.\nAlways prepare a report.");
    expect(result.issues).toEqual([]);
    expect(result.minimum?.value).toBe(0);
    expect(result.drafting?.value).toBe("work-product-drafting@1");
    expect(result.comparison).toBeUndefined();
});

it.each([
    "", "...", "Two days longer", "More than two days above the playbook limit",
    "Do not show findings only", "Show findings only and email the supplier.",
    "Show findings only. Email the supplier.", "Suggest wording. Show findings only.",
    "At least 1 day above the playbook limit. At least two days above the playbook limit.",
    "Always prepare a report. At least 3 days above the playbook limit.",
    "At least 0 days above the playbook limit", "At least zero days above the playbook limit",
    "At least 1000 days above the playbook limit", "At least 1.5 days above the playbook limit",
    "At least -3 days above the playbook limit", "At least 2 days above the original",
])("blocks unsupported or ambiguous wording in %j", text => {
    expect(parseNoticeTask(text).issues.length).toBeGreaterThan(0);
});

it("rejects long input without truncating it to a supported instruction", () => {
    const result = parseNoticeTask("Show findings only." + " ".repeat(1000) + "Send externally.");
    expect(result.issues).toHaveLength(1);
    expect(result.drafting).toBeUndefined();
});
