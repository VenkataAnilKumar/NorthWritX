import { useState } from "react";
import type { AgentEvaluation, AgentLibrary, AgentLibraryAction } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "../ui/form-field";

const examples: Record<string, string> = {
    above: "2 days above the limit", one_above: "1 day above the limit", at_limit: "Exactly at the limit", within: "5 days under the limit",
    shorter: "Shorter than before, still above", no_schedule: "2 days above, schedule missing",
};
const outcomes: Record<AgentEvaluation["results"][number]["status"], string> = {
    passed: "Prepares a report", below_minimum: "No report, below the minimum", missing_schedule: "Stops at the missing schedule",
    withdrawn: "Cannot run, part withdrawn",
};

function outcome(row?: AgentEvaluation["results"][number]) {
    return row ? outcomes[row.status] + (row.status === "passed" && row.delta !== null ? ` · ${row.delta > 0 ? "+" : ""}${row.delta} days from original` : "") : "—";
}

/** Runs two saved versions on the same fixed examples and marks where they differ. */
export function VersionComparison({ data, busy, write }: {
    data: AgentLibrary; busy: boolean; write: (action: AgentLibraryAction) => void;
}) {
    const { versions, evaluations = [], examples: terms = [] } = data;
    // The page reloads after a comparison. Open on the pair that was just compared.
    const recent = evaluations.length > 1 && evaluations[0].at === evaluations[1].at ? evaluations : [];
    const [newer, setNewer] = useState(recent[0]?.preset_id ?? versions[0].id);
    const [older, setOlder] = useState(recent[1]?.preset_id ?? versions[1].id);
    const pair = [older, newer].map(id => ({ version: versions.find(row => row.id === id), result: evaluations.find(row => row.preset_id === id) }));
    const ready = newer !== older && pair.every(({ result }) => result);
    const rows = terms.map(({ id, original, amended, ceiling }) => {
        const [before, after] = pair.map(({ result }) => outcome(result?.results.find(row => row.id === id)));
        return { id, terms: `${original} → ${amended}, limit ${ceiling}`, before, after, changed: before !== after };
    });
    const changed = rows.filter(row => row.changed).length;
    const picker = (id: string, label: string, value: string, change: (id: string) => void) => <div className="min-w-0 flex-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <select id={id} className={FORM_CONTROL_GLASS_CLASS + " h-10"} value={value} disabled={busy} onChange={event => change(event.target.value)}>
            {versions.map(row => <option key={row.id} value={row.id}>{row.revision} · {row.name}</option>)}
        </select>
    </div>;

    return <section aria-label="Compare versions" className="space-y-3">
        <h3 className="font-medium">Compare versions</h3>
        <p className="text-muted-foreground">Runs both versions on the same six made-up examples. No Matter data, model or outside service is used.</p>
        <div className="flex flex-wrap items-end gap-3">
            {picker("compare-older", "First version", older, setOlder)}
            {picker("compare-newer", "Second version", newer, setNewer)}
            <PillButtonUI tone="white" disabled={busy || newer === older}
                onClick={() => write({ action: "evaluate", preset_ids: [older, newer] })}>Compare</PillButtonUI>
        </div>
        {newer === older ? <p>Choose two different versions.</p> : ready && <>
            <p role="status">{changed ? `${changed} of ${rows.length} examples have a different result.` : "Both versions give the same result on every example."}</p>
            <div className="overflow-x-auto" tabIndex={0} role="group" aria-label="Comparison results">
                <table className="w-full min-w-[36rem] text-start">
                    <thead><tr className="border-b border-border">
                        <th scope="col" className="py-2 pe-3 text-start font-medium">Example</th>
                        {pair.map(({ version }) => <th key={version?.id} scope="col" className="py-2 pe-3 text-start font-medium">Version {version?.revision}</th>)}
                    </tr></thead>
                    <tbody>{rows.map(row => <tr key={row.id} className="border-b border-border align-top">
                        <th scope="row" className="py-2 pe-3 text-start font-normal">{examples[row.id] ?? row.id}
                            <span className="block text-muted-foreground">{row.terms}</span></th>
                        <td className="py-2 pe-3">{row.before}</td>
                        <td className="py-2 pe-3">{row.after}{row.changed && <span className="block font-medium text-[var(--workspace-accent)]">Different</span>}</td>
                    </tr>)}</tbody>
                </table>
            </div>
            <p className="text-muted-foreground">This checks the rule only. Each Matter copy still tests its own clauses and sources.</p>
        </>}
    </section>;
}
