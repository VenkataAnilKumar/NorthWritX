import { expect, it } from "vitest";
import { readTeam } from "./NoticeTeam";

it("defaults only an omitted team and rejects malformed or ambiguous links", () => {
    expect(readTeam()).toEqual({ drafting: "work-product-drafting@1", critic: "terms-critic@1", max_passes: 3 });
    expect(readTeam("findings-complete-5")).toEqual({
        drafting: "findings-drafting@1", critic: "completeness-critic@1", max_passes: 5,
    });
    for (const value of ["", ["full-terms-3", "full-terms-2"], "other-terms-1", "full-auto-3",
        "full-terms-0", "full-terms-6", "full-terms-3.5"]) expect(readTeam(value)).toBeNull();
});
