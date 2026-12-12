import { createHash } from "node:crypto";
import type { OntarioResearchCollection, ResearchPassage } from "@northwrit/contracts";

// Selected provisions transcribed from the December 12, 2026 e-Laws PDF.
// The as-of interval ends the day after the published e-Laws currency date.
export const ontarioCollection: OntarioResearchCollection = {
    source_id: "on-eca-2000",
    title: "Electronic Commerce Act, 2000, S.O. 2000, c. 17",
    coverage_from: "2020-05-15",
    coverage_through: "2026-11-27",
};

const sections = [
    { id: "19", label: "s. 19",
        text: [
            "19 (1) An offer, the acceptance of an offer or any other matter that is material to the formation " +
                "or operation of a contract may be expressed,",
            "(a) by means of electronic information or an electronic document; or",
            "(b) by an act that is intended to result in electronic communication, such as,",
            "(i) touching or clicking on an appropriate icon or other place on a computer screen, or",
            "(ii) speaking. 2000, c. 17, s. 19 (1).",
            "Contracting out (2) Subsection (1) applies unless the parties agree otherwise. 2000, c. 17, s. 19 " +
                "(2).",
            "Legal recognition of electronic contracts (3) A contract is not invalid or unenforceable by reason " +
                "only of being in electronic form. 2000, c. 17, s. 19 (3).",
        ].join("\n") },
    { id: "3-1", label: "s. 3(1)",
        text: "3 (1) Nothing in this Act requires a person who uses, provides or accepts information or a document " +
            "to use, provide or accept it in an electronic form without the person’s consent. 2000, c. 17, s. 3 (1)." },
    { id: "26", label: "s. 26",
        text: [
            "26 (1) Nothing in this Act limits the operation of any provision of law that expressly authorizes, " +
                "prohibits or regulates the use of electronic information or electronic documents. 2000, c. 17, s. " +
                "26 (1).",
            "Other requirements continue to apply (2) Nothing in this Act limits the operation of a legal " +
                "requirement for information to be posted or displayed in a specified manner or for any information " +
                "or document to be transmitted by a specified method. 2000, c. 17, s. 26 (2).",
            "References to writing or signing (3) A reference to writing or signing does not in itself " +
                "constitute a prohibition for the purpose of subsection (1) or a legal requirement for the purpose " +
                "of subsection (2). 2000, c. 17, s. 26 (3).",
        ].join("\n") },
    { id: "28", label: "s. 28",
        text: "28 This Act does not apply to legal requirements that are prescribed or belong to prescribed " +
            "classes. 2000, c. 17, s. 28." },
    { id: "31", label: "s. 31",
        text: [
            "31 (1) This Act does not apply to the following documents:",
            "1. Wills and codicils.",
            "2. Trusts created by wills or codicils.",
            "3. Powers of attorney, to the extent that they are in respect of an individual’s financial affairs " +
                "or personal care.",
            "4. Repealed: 2013, c. 2, Sched. 5, s. 2.",
            "5. Negotiable instruments.",
            "6. Documents that are prescribed or belong to a prescribed class. " +
                "2000, c. 17, s. 31 (1); 2013, c. 2, Sched. 5, s. 2.",
            "Exception: documents of title (2) Except for section 23 (contracts for carriage of goods), this Act " +
                "does not apply to documents of title. 2000, c. 17, s. 31 (2).",
        ].join("\n") },
];

export const ontarioPassages: ResearchPassage[] = sections.map(section => ({
    source_id: ontarioCollection.source_id,
    version_id: "on-eca-2000-2020-05-15-through-2026-11-27",
    section_id: section.id,
    title: ontarioCollection.title,
    jurisdiction: "CA-ON",
    source_type: "ontario_statute",
    effective_from: ontarioCollection.coverage_from,
    effective_until: "2026-11-28",
    content_sha256: createHash("sha256").update(section.text).digest("hex"),
    text: section.text,
    provenance: {
        section_label: section.label,
        canonical_url: "https://www.ontario.ca/laws/statute/00e17",
        currency_date: ontarioCollection.coverage_through,
        acquired_on: "2026-12-12",
        source_sha256: "46b43d416cf103c8cbfaa2b17c3c03d35268a73e4bd6b4abda7617c5fbba7f0d",
        copyright_notice: "© King's Printer for Ontario, 2000.",
        version_notice: "This reproduction is not an official version.",
    },
}));
