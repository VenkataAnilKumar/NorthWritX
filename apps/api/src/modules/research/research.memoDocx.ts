import { Document, HeadingLevel, Packer, Paragraph } from "docx";
import type { MemoDraftRun } from "@northwrit/contracts";

export function renderMemo(run: MemoDraftRun) {
    const draft = run.input.versions[run.revision - 1];
    const title = "Ontario · Electronic offer and acceptance";
    return Packer.toBuffer(new Document({
        creator: "NorthWrit", title, sections: [{ children: [
            new Paragraph({ text: title, heading: HeadingLevel.TITLE }),
            new Paragraph(`Synthetic exercise · As of ${run.input.as_of} · Approved revision ${run.revision}`),
            new Paragraph(`Run ${run.id} · Memo ${run.memo_id}`),
            ...draft.finding.split("\n").map(text => new Paragraph(text)),
            new Paragraph({ text: "Source record", heading: HeadingLevel.HEADING_1 }),
            ...run.passages.flatMap(p => p.source_type === "ontario_statute" ? [
                new Paragraph(`${p.provenance.section_label} · ${p.version_id} · SHA-256 ${p.content_sha256}`),
                new Paragraph(p.provenance.canonical_url),
            ] : []),
        ] }],
    }));
}
