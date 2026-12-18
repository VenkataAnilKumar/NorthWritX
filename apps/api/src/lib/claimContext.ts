const sentenceSegmenter = new Intl.Segmenter("en-CA", { granularity: "sentence" });

export function claimContext(finding: string, claim: string): string | null {
    if (!claim) return null;
    const sentences = sentenceSegmenter.segment(finding);
    let context: string | null = null;
    for (let at = finding.indexOf(claim); at >= 0; at = finding.indexOf(claim, at + 1)) {
        const first = sentences.containing(at);
        const last = sentences.containing(at + claim.length - 1);
        if (!first || !last) return null;
        const match = finding.slice(first.index, last.index + last.segment.length).trim();
        if (context !== null && context !== match) return null;
        context = match;
    }
    return context;
}
