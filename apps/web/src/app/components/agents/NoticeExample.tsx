import { BookOpen, ChevronDown, FileText, Files, type LucideIcon } from "lucide-react";
import { sampleNotice } from "./starters";

const { original, amended, ceiling } = sampleNotice;

function Passage({ icon: Icon, label, days, before, after }: {
    icon: LucideIcon; label: string; days: number; before: string; after: string;
}) {
    return <details className="group border-t border-border">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-3 hover:bg-app-surface-active focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex flex-1 flex-wrap justify-between gap-x-2">
                <span>{label}</span>
                <span className="font-medium tabular-nums">{days} days</span>
            </span>
            <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
        </summary>
        <blockquote className="mx-2 mt-2 mb-4 border-l-2 border-border pl-3 font-serif text-lg leading-snug">
            {before} <mark className="bg-[var(--excerpt-selection-background)] text-inherit">{days} days</mark>{after}
        </blockquote>
    </details>;
}

export function NoticeExample() {
    return <section aria-label="Notice comparison example" className="agent-example min-w-0 rounded-[17px] p-4 sm:p-6">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Synthetic example · No Matter data</p>
        <h4 className="font-serif text-[27px] leading-tight">Notice exceeds the limit by {amended - ceiling} days</h4>
        <p className="mt-2 mb-4 text-muted-foreground">The amendment adds {amended - original} days to the original notice period.</p>
        <Passage icon={FileText} label="Agreement §8.2" days={original}
            before="Either party may terminate this agreement by giving at least" after="’ written notice." />
        <Passage icon={Files} label="Amendment §2" days={amended}
            before="Section 8.2 now requires at least" after="’ written notice." />
        <Passage icon={BookOpen} label="Playbook · Notice limit" days={ceiling}
            before="Refer any notice period longer than" after=" to counsel for review." />
    </section>;
}
