import Link from "next/link";
import type { WorkProductReadResponse } from "@northwrit/contracts";
import { GlassCardUI } from "@northwrit/ui";

export function NoticeIntakeLink({ projectId }: { projectId: string }) {
    return <Link className="text-sm underline underline-offset-4" href={{
        pathname: `/projects/${encodeURIComponent(projectId)}/drafts`, query: { intake: "notice" },
    }}>Contract Intake &amp; Review</Link>;
}

export function NoticeIntakePlan({ matter, selected, dirty, historical, failed }: {
    matter: string;
    selected: WorkProductReadResponse | null;
    dirty: boolean;
    historical: boolean;
    failed: boolean;
}) {
    const guidance = failed ? "Reload the draft to check its sources."
        : dirty ? "Save your changes before continuing."
        : !selected ? "Choose a saved draft below or create one with the agreement and amendment attached."
        : historical ? "Open the current revision to continue."
        : selected.evidence_status !== "current" ? "Resolve the unavailable sources before starting a review."
        : selected.version.sources.length < 2 ? "Attach the agreement and amendment as two distinct versions and save this draft."
        : "Select the governing amendment and your playbook rule, then preview the finding.";
    return <GlassCardUI><section aria-label="Contract intake plan" className="space-y-2 p-5 text-sm [overflow-wrap:anywhere]">
        <h3 className="text-base font-medium">Contract Intake &amp; Review</h3>
        <p>{matter}{selected && !failed && <> · {selected.version.title} · Revision {selected.version.revision}</>}</p>
        <p>Check one notice period against a playbook ceiling. Evidence Review matches both clauses.
            Contract Review compares the terms. Choose the drafting and review specialists when you confirm the preview.</p>
        <p className="font-medium" role="status">{guidance}</p>
    </section></GlassCardUI>;
}
