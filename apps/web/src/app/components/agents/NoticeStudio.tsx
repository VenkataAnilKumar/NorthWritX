"use client";

import Link from "next/link";
import { useState } from "react";
import { GlassCardUI, PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FormTextInput, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import type { LibraryProps } from "./AgentHome";

const link = "font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

export function NoticeStudio({ team, data, busy, change }: LibraryProps & { team: boolean }) {
    const latest = data.versions[0];
    const [name, setName] = useState(latest?.name ?? "");
    const [days, setDays] = useState(String(latest?.minimum_days ?? 1));
    const [amended, setAmended] = useState("47");
    const [ceiling, setCeiling] = useState("45");
    const [tested, setTested] = useState(false);
    const [selected, setSelected] = useState("");
    const [restore, setRestore] = useState("");
    const source = data.sources.find(row => row.id === selected);
    const installed = data.installed.includes("contract-notice@1");
    const valid = [amended, ceiling].every(value => /^[1-9]\d{0,2}$/.test(value)) && /^\d{1,3}$/.test(days);
    const excess = Math.max(0, Number(amended) - Number(ceiling));
    const dirty = name.trim() !== latest?.name || Number(days) !== latest?.minimum_days || days === "";
    const fields = [
        { label: "Amended notice days", value: amended, set: setAmended },
        { label: "Playbook ceiling", value: ceiling, set: setCeiling },
    ];
    if (team) return <section className="space-y-4">
        <h2 className="font-serif text-2xl">Contract Review team</h2>
        <p>A fixed, rule-based handoff for notice periods. Each role uses the same two document versions and playbook rule.</p>
        <ol className="grid gap-3 md:grid-cols-3">
            {[
                ["Evidence Review", "Confirm the selected notice excerpts against the indexed agreement and amendment."],
                ["Contract Review", "Compare the operative notice period with your playbook ceiling."],
                ["Work Product Drafting", "Prepare a private exception report for your sharing decision."],
            ].map(([title, text], index) => <li key={title}><GlassCardUI><div className="space-y-3 p-5">
                <h3 className="font-medium">{index + 1}. {title}</h3><p className="text-muted-foreground">{text}</p>
            </div></GlassCardUI></li>)}
        </ol>
        <p>The handoff runs after you confirm the preview in a Matter. No model or external service is used.</p>
        <div className="flex flex-wrap gap-4">
            <Link className={link} href="/agents?view=overview&start=contract">Start a team review</Link>
            <Link className={link} href="/agents?view=builder">Test a threshold</Link>
        </div>
    </section>;

    return <section className="space-y-5">
        <header className="space-y-2">
            <h2 className="font-serif text-2xl">Notice review preset</h2>
            <p className="text-muted-foreground">Configure one private Contract Review preset for this workspace.
                Only the name and threshold carry over to a Matter. Each copy needs its own evidence check.</p>
        </header>
        <div className="grid items-start gap-4 lg:grid-cols-2">
            <GlassCardUI><div className="space-y-4 p-5">
                <h3 className="text-lg font-medium">Test with sample terms</h3>
                <div><FieldLabel htmlFor="preset-name">Preset name</FieldLabel>
                    <FormTextInput id="preset-name" disabled={busy} maxLength={80} placeholder="Supplier notice check" value={name}
                        onChange={event => { setName(event.target.value); setTested(false); }} /></div>
                <div><FieldLabel htmlFor="preset-min">Minimum days above the ceiling</FieldLabel>
                    <FormTextInput id="preset-min" inputMode="numeric" disabled={busy} maxLength={3} value={days}
                        onChange={event => { setDays(event.target.value); setTested(false); }} />
                    <p className="mt-1 text-muted-foreground">Use 0 to always prepare a report. Use 1 for any excess.</p>
                </div>
                <fieldset className="grid gap-3 sm:grid-cols-2">
                    <legend className="mb-2 font-medium">Synthetic example · no Matter data</legend>
                    {fields.map(({ label, value, set }, index) => <div key={label}>
                        <FieldLabel htmlFor={"sample-" + index}>{label}</FieldLabel>
                        <FormTextInput id={"sample-" + index} inputMode="numeric" maxLength={3} disabled={busy} value={value}
                            onChange={event => { set(event.target.value); setTested(false); }} />
                    </div>)}
                </fieldset>
                {!valid && <p role="alert">Use 1–999 whole days for each sample term and 0–999 for the minimum.</p>}
                <PillButtonUI tone="white" disabled={!valid || busy} onClick={() => setTested(true)}>Test example</PillButtonUI>
                {tested && <p role="status">{excess} {excess === 1 ? "day" : "days"} over the ceiling. {excess >= Number(days)
                    ? "This example would prepare a report." : "Below the minimum. No report would be prepared."}</p>}
                {!installed ? <p><Link className={link} href="/lexhub?view=agents">Install Contract Review</Link> to save a preset.</p> :
                    <div className="space-y-2">
                        <p className="text-muted-foreground">Use a name of 3–80 characters. Test the example before saving each version.</p>
                        <PillButtonUI tone="white" disabled={busy || !tested || !dirty || !valid || name.trim().length < 3}
                            onClick={() => void change({ action: "save", revision: latest?.revision ?? 0,
                                minimum_days: Number(days), name: name.trim() })}>Save private version</PillButtonUI>
                    </div>}
            </div></GlassCardUI>
            <GlassCardUI><div className="space-y-4 p-5">
                <h3 className="text-lg font-medium">Use a saved version</h3>
                {!latest ? <p>Save a version to copy its settings into a completed Matter review.</p> : <>
                    <p className="font-medium">{latest.name} · Version {latest.revision}</p>
                    <p>Minimum excess · {latest.minimum_days} days</p>
                    {data.sources.length ? <>
                        <div><FieldLabel htmlFor="preset-source">Completed review without a setup</FieldLabel>
                            <select id="preset-source" className={FORM_CONTROL_GLASS_CLASS + " h-10"} value={selected}
                                disabled={busy || dirty} onChange={event => setSelected(event.target.value)}>
                                <option value="">Choose a review</option>
                                {data.sources.map(row => <option key={row.id} value={row.id}>
                                    {row.matter} · {new Date(row.created_at).toLocaleString()} · {row.id.slice(0, 8)}
                                </option>)}
                            </select>
                        </div>
                        <p>Choose from your 25 latest eligible reviews. This creates an independent private draft.
                            Editing or removing this preset leaves existing copies unchanged.</p>
                        <PillButtonUI tone="white" disabled={!source || busy || dirty}
                            onClick={() => source && void change({ action: "copy", revision: latest.revision,
                                preset_id: latest.id, source_run: source.id })}>Copy to Matter draft</PillButtonUI>
                    </> : <p>No unused saved reviews available. <Link className={link} href="/agents?view=overview&start=contract">Start a Contract Review</Link></p>}
                    {dirty && <PillButtonUI tone="white" disabled={busy} onClick={() => {
                        setName(latest.name); setDays(String(latest.minimum_days)); setTested(false);
                    }}>Discard changes</PillButtonUI>}
                    {data.versions.length > 1 && <>
                        <FieldLabel htmlFor="preset-history">Previous versions</FieldLabel>
                        <select id="preset-history" disabled={busy || dirty} value={restore}
                            className={FORM_CONTROL_GLASS_CLASS + " h-10"} onChange={event => setRestore(event.target.value)}>
                            <option value="">Choose an earlier version</option>
                            {data.versions.slice(1).map(version => <option value={version.id} key={version.id}>
                                {version.revision} · {version.name} · {version.minimum_days} days
                            </option>)}
                        </select>
                        <PillButtonUI tone="white" disabled={busy || dirty || !restore}
                            onClick={() => void change({ action: "restore", revision: latest.revision, preset_id: restore })}>
                            Restore as new version
                        </PillButtonUI>
                    </>}
                </>}
            </div></GlassCardUI>
        </div>
    </section>;
}
