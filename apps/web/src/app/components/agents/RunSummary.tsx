import { ArrowUpRight, BookOpen, FileCheck2 } from "lucide-react";
import type { LibraryRun, MatterAgentRun } from "@northwrit/contracts";

export function activityLabel(run: LibraryRun) {
    switch (run.status) {
        case "queued": return "Waiting to prepare";
        case "running": return run.agent === "contract" ? "Checking evidence" : "Preparing memo";
        case "review": return run.pending ? "Awaiting your review" : "Review closed";
        case "partial": return "Preparation interrupted";
        case "failed": return "Preparation failed";
        case "cancelled": return "Stopped";
        case "completed": return run.agent === "contract" ? "Report saved" : "Memo approved";
        default: return "Check run status";
    }
}

export const runLink = "flex flex-wrap items-center justify-between gap-3 rounded-xl bg-app-surface p-4 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring [overflow-wrap:anywhere]";

type Props = { run: LibraryRun; action: string } | { run: MatterAgentRun; action: string; description: string };

export function RunSummary(props: Props) {
    const { run, action } = props;
    const contract = run.agent === "contract";
    const Icon = contract ? FileCheck2 : BookOpen;
    const deadline = run.status === "review" && run.review_until;
    const status = "description" in props ? props.description : activityLabel(props.run);
    return <>
        <span className="flex min-w-0 items-start gap-3">
            <span className="rounded-xl bg-app-surface-active p-2"><Icon aria-hidden size={18} /></span>
            <span className="min-w-0 space-y-1">
                <span className="block font-medium">{contract ? "Contract Review" : "Research Memo"}
                    {"matter" in run && " · " + run.matter}</span>
                <span className="block">{status}
                    {"revision" in run && " · " + (contract ? "Attempt " : "Revision ") + run.revision}</span>
                <span className="block text-xs text-muted-foreground">
                    Started <time dateTime={run.created_at}>{new Date(run.created_at).toLocaleString()}</time>
                </span>
                {deadline && <span className="block font-medium">Review by <time dateTime={deadline}>{new Date(deadline).toLocaleString()}</time></span>}
            </span>
        </span>
        <span className="inline-flex items-center gap-1 font-medium underline underline-offset-4">{action}<ArrowUpRight size={15} aria-hidden /></span>
    </>;
}
