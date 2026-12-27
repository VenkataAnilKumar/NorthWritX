import type { NoticeTeam } from "@northwrit/contracts";

export const noticeTaskExample = "Flag supplier notice periods at least two days above the playbook limit. Show findings only. Include the change from the original.";

type Choice<T> = { phrase: string; value: T };
export type NoticeProposal = {
    minimum?: Choice<number>;
    drafting?: Choice<NoticeTeam["drafting"]>;
    comparison?: Choice<"notice-change@1">;
    issues: { phrase: string; message: string }[];
};

const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

// Match entire sentences. A recognized substring must never authorize a partial edit.
export function parseNoticeTask(text: string): NoticeProposal {
    const proposal: NoticeProposal = { issues: [] };
    const unresolved = (phrase: string, message: string) => proposal.issues.push({ phrase, message });
    if (text.length > 1000) {
        unresolved("", "Shorten the request to 1,000 characters or fewer.");
        return proposal;
    }
    const sentences = text.split(".").map(part => part.trim()).filter(Boolean);
    if (!sentences.length) unresolved("", "Describe a notice check or use the example.");
    for (const phrase of sentences) {
        const sentence = phrase.toLowerCase().replace(/\s+/g, " ");
        const threshold = /^at least ([a-z]+|[1-9]\d{0,2}) days? above the playbook limit$/.exec(
            sentence.replace(/^flag supplier notice periods /, ""));
        if (threshold || sentence === "always prepare a report") {
            const value = threshold ? Number(threshold[1]) || words.indexOf(threshold[1]) + 1 : 0;
            if (threshold && !value) {
                unresolved(phrase, "Use 1–999 whole days, or “always prepare a report” for no minimum.");
            } else if (proposal.minimum && proposal.minimum.value !== value) {
                unresolved(phrase, "Choose one minimum above the playbook limit.");
            } else {
                proposal.minimum = { phrase, value };
            }
        } else if (sentence === "show findings only" || sentence === "suggest wording") {
            const value = sentence === "show findings only" ? "findings-drafting@1" : "work-product-drafting@1";
            if (proposal.drafting && proposal.drafting.value !== value) {
                unresolved(phrase, "Choose either findings only or suggested wording.");
            } else {
                proposal.drafting = { phrase, value };
            }
        } else if (sentence === "include the change from the original") {
            proposal.comparison = { phrase, value: "notice-change@1" };
        } else if (/\b(send|email|share|forward|publish)\b/.test(sentence)) {
            unresolved(phrase, "This preset cannot send or share reports. Remove the instruction to continue.");
        } else {
            unresolved(phrase, "Use a supported sentence or adjust the settings manually.");
        }
    }
    return proposal;
}
