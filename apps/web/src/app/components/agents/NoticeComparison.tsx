import type { NoticeReviewResult } from "@northwrit/contracts";

type Finding = Omit<NoticeReviewResult, "saved">;

export function daysLabel(days: number) {
    return days + (days === 1 ? " day" : " days");
}

// Use the server's result. A zero excess can mean either at or below the limit.
export function NoticeComparison({ original, amended, ceiling, excess }: {
    original: number; amended: number; ceiling: number; excess: number;
}) {
    return <div className="@container space-y-3">
        <p className="font-serif text-2xl leading-tight">{excess > 0 ? daysLabel(excess) + " over the playbook limit"
            : amended === ceiling ? "At the playbook limit" : "Below the playbook limit"}</p>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 border-y border-border py-3">
            {([["Agreement", original], ["Amendment", amended], ["Playbook limit", ceiling]] as const).map(([label, days]) =>
                <div key={label} className="flex grow flex-wrap items-baseline justify-between gap-x-2 @xs:block">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-medium tabular-nums">{daysLabel(days)}</dd>
                </div>)}
        </dl>
    </div>;
}

export function NoticeEvidence({ finding, expanded = false }: { finding: Finding; expanded?: boolean }) {
    const { original, amendment, rule } = finding;
    return <div className="min-w-0 space-y-3 rounded-xl bg-app-surface-hover p-4 [overflow-wrap:anywhere]">
        <NoticeComparison original={original.days} amended={amendment.days} ceiling={rule.ceiling_days} excess={finding.excess_days} />
        {finding.missing_schedule && <p>Reported missing schedule · {finding.missing_schedule}</p>}
        <details open={expanded}>
            <summary className="cursor-pointer font-medium focus-visible:ring-2 focus-visible:ring-ring">
                Inspect clauses and playbook rule
            </summary>
            <dl className="mt-3 space-y-4">
                {[original, amendment].map(({ source, excerpt }, index) => <div key={source.version_id}>
                    <dt className="text-xs font-medium text-muted-foreground">{index === 0 ? "Agreement" : "Amendment"} · {source.filename}
                        {source.version_number != null && " · v" + source.version_number}</dt>
                    <dd className="mt-1 whitespace-pre-wrap border-l-2 border-border pl-3 font-serif text-lg leading-snug">{excerpt}</dd>
                </div>)}
                <div>
                    <dt className="text-xs font-medium text-muted-foreground">{rule.playbook_name} · {rule.name}</dt>
                    <dd className="mt-1 whitespace-pre-wrap border-l-2 border-border pl-3 font-serif text-lg leading-snug">{rule.criteria}</dd>
                </div>
            </dl>
        </details>
    </div>;
}
