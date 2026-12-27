"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { BuilderInput, NoticeTeam } from "@northwrit/contracts";
import { ArrowRight, LockKeyhole, Play } from "lucide-react";
import type { NoticeProposal } from "@/app/lib/noticeProposal";
import { NoticeTask } from "./NoticeTask";
import { AgentPageIntro } from "./AgentPageIntro";
import { PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FormTextInput, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { TABLE_CHECKBOX_CLASS } from "../shared/TablePrimitive";
import { ModalTextarea } from "../modals/ModalTextarea";
import { NoticeTeamFields, criticNames, draftingNames } from "./NoticeTeam";
import { daysLabel, NoticeComparison } from "./NoticeComparison";
import { sampleNotice, type LibraryProps } from "./starters";

const link = "font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";
const sampleFields = [
    ["original", "Original notice days"], ["amended", "Amended notice days"], ["ceiling", "Playbook ceiling"],
] as const;

export function NoticeStudio(props: LibraryProps) {
    const [reset, setReset] = useState(0);
    return <Editor key={reset} {...props} reset={() => setReset(n => n + 1)} />;
}

function Editor({ data, busy, change, reset }: LibraryProps & { reset: () => void }) {
    const latest = data.versions[0];
    const draft = data.draft;
    const saved = draft ?? latest;
    const [name, setName] = useState(saved?.name ?? "");
    const [days, setDays] = useState(String(saved?.minimum_days ?? 1));
    const [instructions, setInstructions] = useState(saved?.workflow?.instructions ?? "");
    const [team, setTeam] = useState<NoticeTeam>(saved?.workflow?.team ?? {
        drafting: "work-product-drafting@1", critic: "terms-critic@1", max_passes: 3,
    });
    const [terms, setTerms] = useState(() => Object.fromEntries(sampleFields.map(([key]) =>
        [key, String(draft?.sample[key] ?? sampleNotice[key])])));
    const [missing, setMissing] = useState(draft?.sample.missing_schedule ?? false);
    const [edited, setEdited] = useState(false);
    const [preview, setPreview] = useState<NoticeProposal>();
    const nameInput = useRef<HTMLInputElement>(null);
    function markEdited() {
        setPreview(undefined);
        setEdited(true);
    }
    const [selected, setSelected] = useState("");
    const [restore, setRestore] = useState("");
    const source = data.sources.find(row => row.id === selected);
    const installed = data.installed.includes("contract-notice@1");
    const valid = sampleFields.every(([key]) => /^[1-9]\d{0,2}$/.test(terms[key])) && /^\d{1,3}$/.test(days);
    const base = { revision: latest?.revision ?? 0, draft_id: draft?.id ?? null };
    const blocked = busy || !!preview || !valid || name.trim().length < 3;
    const dirty = edited || !!draft;
    const result = !edited && draft?.result;
    function submit(action: "draft" | "test") {
        const input: BuilderInput = {
            name: name.trim(), minimum_days: Number(days), workflow: { instructions: instructions.trim(), team },
            sample: { original: Number(terms.original), amended: Number(terms.amended), ceiling: Number(terms.ceiling),
                missing_schedule: missing },
        };
        void change({ action, ...base, input });
    }

    if (!installed) return <section>
        <AgentPageIntro title="Contract Review builder" description="Choose the notice checks, test a sample agreement and save a private version." />
        <div className="agent-paper mx-auto max-w-xl space-y-5 p-7 text-center">
            <p>Install Contract Review from LexHub to create a private preset. You can inspect the sample clauses there first.</p>
            <Link className="agent-action" href="/lexhub?view=agents">Install Contract Review <ArrowRight size={16} aria-hidden /></Link>
        </div>
    </section>;

    return <section className="space-y-5 [overflow-wrap:anywhere]">
        <AgentPageIntro title="Contract Review builder" description="Test your notice rule with sample terms before using it in a Matter.">
            <p className="inline-flex items-center gap-2 text-[13px] font-medium" role="status">
                <LockKeyhole size={14} aria-hidden />
                {edited ? "Unsaved changes" : draft ? "Private draft" : latest ? "Private version " + latest.revision : "New private preset"}
            </p>
        </AgentPageIntro>
        <div className="agent-studio">
            <NoticeTask days={days} team={team} busy={busy} preview={preview} review={setPreview}
                apply={(nextDays, nextTeam) => {
                    setDays(nextDays);
                    setTeam(nextTeam);
                    markEdited();
                    nameInput.current?.focus();
                }} />
        </div>
        <div className="agent-studio grid items-start gap-5 @4xl:grid-cols-2">
            <div className="min-w-0 space-y-5" onChange={markEdited}>
                <section className="agent-paper space-y-4">
                    <h3><span>1</span>Define the review</h3>
                    <div><FieldLabel htmlFor="preset-name">Preset name</FieldLabel>
                        <FormTextInput id="preset-name" ref={nameInput} disabled={busy} maxLength={80} placeholder="Supplier notice check" value={name}
                            onChange={event => setName(event.target.value)} />
                        <p className="mt-1 text-muted-foreground">Use 3–80 characters.</p>
                    </div>
                    <div><FieldLabel htmlFor="preset-guide">Private reviewer instructions</FieldLabel>
                        <ModalTextarea id="preset-guide" disabled={busy} maxLength={500} value={instructions}
                            placeholder="Confirm the notice address before sharing." onChange={event => setInstructions(event.target.value)} />
                        <p className="text-muted-foreground">Shown to you at review time. These notes stay out of the shared report. Leave out client names and secrets.</p>
                    </div>
                </section>
                <section className="agent-paper space-y-4">
                    <h3><span>2</span>Choose steps</h3>
                    <p>Check both pinned clauses against the playbook ceiling.</p>
                    <div><FieldLabel htmlFor="preset-min">Minimum days above the ceiling</FieldLabel>
                        <FormTextInput id="preset-min" inputMode="numeric" disabled={busy} maxLength={3} value={days}
                            onChange={event => setDays(event.target.value)} />
                        <p className="mt-1 text-muted-foreground">Use 0 to always prepare a report. Use 1 for any excess.</p>
                    </div>
                    <label className="flex items-center gap-2"><input type="checkbox" className={TABLE_CHECKBOX_CLASS}
                        checked={!!team.comparison} disabled={busy} onChange={event => setTeam({ ...team,
                            comparison: event.target.checked ? "notice-change@1" : undefined })} />
                        Include change from the original notice period</label>
                    <NoticeTeamFields team={team} change={setTeam} disabled={busy} />
                </section>
            </div>
            <div className="min-w-0 space-y-5">
                <section className="agent-paper space-y-4">
                    <h3><span>3</span>Test with sample terms</h3>
                    <fieldset disabled={busy} className="agent-sample grid min-w-0 gap-3" onChange={markEdited}>
                        <legend className="mb-3 text-[13px] font-medium text-[var(--workspace-accent)]">Synthetic example · no Matter data</legend>
                        {sampleFields.map(([key, label]) => <div key={key}>
                            <FieldLabel htmlFor={"sample-" + key}>{label}</FieldLabel>
                            <FormTextInput id={"sample-" + key} inputMode="numeric" maxLength={3} value={terms[key]}
                                onChange={event => setTerms({ ...terms, [key]: event.target.value })} />
                        </div>)}
                        <label className="col-span-full flex items-center gap-2"><input type="checkbox" className={TABLE_CHECKBOX_CLASS}
                            checked={missing} onChange={event => setMissing(event.target.checked)} />A schedule is missing</label>
                    </fieldset>
                    {!valid && <p role="alert">Use 1–999 whole days for each sample term and 0–999 for the minimum.</p>}
                    <div className="flex flex-wrap gap-2">
                        <PillButtonUI tone="white" disabled={blocked || (!edited && !!draft)} onClick={() => submit("draft")}>Save private draft</PillButtonUI>
                        <PillButtonUI tone={result ? "white" : "black"} className={result ? undefined : "agent-action"} disabled={blocked} onClick={() => submit("test")}><Play size={14} aria-hidden /> Test example</PillButtonUI>
                    </div>
                    {result && draft ? <div role="status" className="agent-example space-y-3 rounded-xl p-4">
                        <p className="text-xs font-medium text-muted-foreground">Synthetic test · {draft.name}</p>
                        <NoticeComparison {...draft.sample} excess={result.excess} />
                        {result.delta !== null && <p>Change from original (days) · {result.delta}</p>}
                        <p>{draft.minimum_days ? "Minimum excess · " + daysLabel(draft.minimum_days) : "No minimum excess required"}</p>
                        <p className="font-medium">{result.status === "passed"
                            ? "This example would prepare a report." : result.status === "missing_schedule"
                                ? "Completeness Review stopped at the missing schedule. Resolve the missing evidence before continuing."
                                : "Below the minimum. No report would be prepared."}</p>
                        {result.status === "passed" && <p>{draftingNames[team.drafting]} · {criticNames[team.critic]}
                            {missing && " · Missing schedule flagged for counsel"}</p>}
                        <p className="text-xs text-muted-foreground">Rule simulation · 0 model tokens · No external calls</p>
                    </div> : <p className="text-muted-foreground">{name.trim().length < 3 ? "Enter a preset name to test the example."
                        : draft && !edited ? "Private draft saved. Test the example before saving a version."
                        : "Test the example before saving a version."}</p>}
                    <div className="flex flex-wrap gap-2">
                        <PillButtonUI tone="black" className="agent-action" disabled={busy || !!preview || !result || result.status !== "passed"}
                            onClick={() => draft && void change({ action: "save", ...base, draft_id: draft.id })}>Save private version</PillButtonUI>
                        {edited ? <PillButtonUI tone="white" disabled={busy} onClick={reset}>Discard changes</PillButtonUI>
                            : draft && <PillButtonUI tone="white" disabled={busy}
                            onClick={() => void change({ action: "discard", ...base, draft_id: draft.id })}>Discard private draft</PillButtonUI>}
                    </div>
                </section>
                <section className="agent-paper space-y-4">
                    <h3><span>4</span>Use a saved version</h3>
                    {!latest ? <p>Save a version to copy its settings to a completed review. Each Matter still needs its own evidence test and sharing decision.</p> : <>
                        <p className="font-medium">{latest.name} · Version {latest.revision}</p>
                        <p>Minimum excess · {latest.minimum_days} days</p>
                        {latest.workflow && <p>{draftingNames[latest.workflow.team.drafting]} · {criticNames[latest.workflow.team.critic]}</p>}
                        {data.sources.length ? <>
                            <div><FieldLabel htmlFor="preset-source">Completed review without a setup</FieldLabel>
                                <select id="preset-source" className={FORM_CONTROL_GLASS_CLASS + " h-10"} value={selected}
                                    disabled={busy || !!preview || dirty} onChange={event => setSelected(event.target.value)}>
                                    <option value="">Choose a review</option>
                                    {data.sources.map(row => <option key={row.id} value={row.id}>
                                        {row.matter} · {new Date(row.created_at).toLocaleString()} · {row.id.slice(0, 8)}
                                    </option>)}
                                </select>
                            </div>
                            <p>Choose from your 25 latest eligible reviews. This creates an independent private draft.
                                Editing or removing this preset leaves existing copies unchanged.</p>
                            <PillButtonUI tone="black" className="agent-action" disabled={!source || busy || !!preview || dirty}
                                onClick={() => source && void change({ action: "copy", revision: latest.revision,
                                    preset_id: latest.id, source_run: source.id })}>Copy to Matter draft</PillButtonUI>
                        </> : <p>No unused saved reviews available. <Link className={link} href="/agents?view=overview&start=contract">Start a Contract Review</Link></p>}
                        {preview ? <p>Finish the preview before copying or restoring.</p>
                            : dirty && <p>Save a new version or discard the draft before copying or restoring.</p>}
                        {data.versions.length > 1 && <>
                            <FieldLabel htmlFor="preset-history">Previous versions</FieldLabel>
                            <select id="preset-history" disabled={busy || !!preview || dirty} value={restore}
                                className={FORM_CONTROL_GLASS_CLASS + " h-10"} onChange={event => setRestore(event.target.value)}>
                                <option value="">Choose an earlier version</option>
                                {data.versions.slice(1).map(version => <option value={version.id} key={version.id}>
                                    {version.revision} · {version.name} · {version.minimum_days} days
                                </option>)}
                            </select>
                            <PillButtonUI tone="white" disabled={busy || !!preview || dirty || !restore}
                                onClick={() => void change({ action: "restore", revision: latest.revision, preset_id: restore })}>
                                Restore as new version
                            </PillButtonUI>
                        </>}
                    </>}
                </section>
            </div>
        </div>
    </section>;
}
