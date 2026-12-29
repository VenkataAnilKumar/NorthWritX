"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AgentLibrary, AgentLibraryAction, BuilderInput, NoticeTeam } from "@northwrit/contracts";
import { ArrowRight, BookOpenCheck, FileCheck2, FilePenLine, FilePlus2, Files, FileText, FlaskConical, ListChecks, LockKeyhole, Play, Scale, ServerOff, Split, UserRoundCheck } from "lucide-react";
import type { NoticeProposal } from "@/app/lib/noticeProposal";
import type { NoticeStep } from "./NoticeCanvas";
import { PreviewEditor } from "./sim/PreviewEditor";
import { NoticeCopy } from "./NoticeCopy";
import { NoticeTask } from "./NoticeTask";
import { AgentPageIntro } from "./AgentPageIntro";
import { PillButtonUI } from "@northwrit/ui";
import { FieldLabel, FormTextInput, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { TABLE_CHECKBOX_CLASS } from "../shared/TablePrimitive";
import { ModalTextarea } from "../modals/ModalTextarea";
import { NoticeTools } from "./NoticeTools";
import { NoticeVersions } from "./NoticeVersions";
import { AttemptsField, NoticeTeamFields, criticNames, draftingNames, withdrawnChoices } from "./NoticeTeam";
import { daysLabel, NoticeComparison } from "./NoticeComparison";
import { NorthWritApiError } from "@/app/lib/northwritApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import AgentProfileView from "./lobehub/AgentProfile";
import { buildAgentProfileTabPath, type AgentProfileTab } from "./lobehub/AgentProfile/tabOptions";
import ItemRow from "./lobehub/ProfileEditor/ItemRow";
import ToolListGroup from "./lobehub/ProfileEditor/ToolListGroup";
import { NoticeDraftRecovery, lostLibraryAccess, noticeFields } from "./NoticeDraftRecovery";

const link = "font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";
const sampleFields = [
    ["original", "Original notice days"], ["amended", "Amended notice days"], ["ceiling", "Playbook ceiling"],
] as const;

const NoticeCanvas = dynamic(() => import("./NoticeCanvas"), {
    ssr: false, loading: () => <p role="status" className="text-muted-foreground">Loading the steps…</p>,
});

const requiredEvidence = [
    { icon: FileText, title: "Agreement clause", description: "The original notice clause, pinned to one document version." },
    { icon: FilePlus2, title: "Amendment clause", description: "The clause that changes the notice period, pinned to one document version." },
    { icon: Scale, title: "Playbook rule", description: "The longest notice period your playbook allows." },
];
const fixedSkills = [
    { icon: FileCheck2, title: "Evidence Review", description: "Checks the two notice clauses you select." },
    { icon: BookOpenCheck, title: "Contract Review", description: "Compares the amendment with your playbook limit." },
];
const lockedRules = [
    { icon: UserRoundCheck, title: "You decide what is shared", description: "Every report stays private unless you choose to share it." },
    { icon: FlaskConical, title: "Tested in each Matter", description: "A copy must pass a test on the Matter's own evidence before you can enable it." },
    { icon: ServerOff, title: "No model or external service", description: "Checks follow fixed rules inside NorthWrit." },
];

const emptyPages = { instructions: null, knowledge: null, skills: null, tools: null, guardrails: null, versions: null };

type StudioProps = {
    /** Shows one Builder page at a time. Without it the whole form is on one page. */
    section?: AgentProfileTab;
    workspace: string;
    data: AgentLibrary;
    busy: boolean;
    change: (action: AgentLibraryAction, recover?: (error: unknown) => void) => Promise<boolean>;
    adopt: (data: AgentLibrary) => void;
    unavailable: () => void;
};

export function NoticeStudio(props: StudioProps) {
    const [reset, setReset] = useState(0);
    return <Editor key={reset} {...props} reset={() => setReset(n => n + 1)} />;
}

function Editor({ section, data, busy, change, reset, workspace, unavailable, adopt }: StudioProps & { reset: () => void }) {
    const latest = data.versions[0];
    const draft = data.draft;
    const [fields, setFields] = useState(() => noticeFields(data));
    const { name, instructions, days, missing, drafting, critic, max_passes, comparison } = fields;
    const team: NoticeTeam = { drafting, critic, max_passes, comparison: comparison ? "notice-change@1" : undefined };
    const [recovering, setRecovering] = useState(false);
    const [validation, setValidation] = useState("");
    function write(action: AgentLibraryAction) {
        setValidation("");
        void change(action, error => {
            if (error instanceof NorthWritApiError && error.code === "agent_withdrawn")
                setValidation(userFacingApiError(error, "An administrator has withdrawn part of this setup."));
            else if (error instanceof NorthWritApiError && error.code === "version_unavailable")
                setValidation(userFacingApiError(error, "This version is suspended, retired or withdrawn."));
            else if (lostLibraryAccess(error)) unavailable();
            else if (error instanceof NorthWritApiError && error.status === 400) {
                setValidation(userFacingApiError(error, "Check your settings and try again."));
            } else setRecovering(true);
        });
    }
    const [edited, setEdited] = useState(false);
    const [preview, setPreview] = useState<NoticeProposal>();
    const nameInput = useRef<HTMLInputElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const [applied, setApplied] = useState(false);
    const returnFocus = useRef(false);
    useEffect(() => {
        if (!recovering && returnFocus.current) {
            (section ? heading : nameInput).current?.focus();
            returnFocus.current = false;
        }
    }, [recovering, section]);
    function focusEditor() {
        (section ? heading : nameInput).current?.focus();
    }
    function resume() {
        returnFocus.current = true;
        setRecovering(false);
    }
    function edit(changes: Partial<typeof fields>) {
        setFields(current => ({ ...current, ...changes }));
        setValidation("");
        setPreview(undefined);
        setApplied(false);
        setEdited(true);
    }
    // The panel starts open where it fits beside the page.
    const [describe, setDescribe] = useState(() => !!section && window.innerWidth >= 1200);
    const [step, setStep] = useState<NoticeStep>();
    const stepHeading = useRef<HTMLHeadingElement>(null);
    useEffect(() => { stepHeading.current?.focus(); }, [step]);
    function closeStep() {
        document.querySelector<HTMLElement>(`[data-block-id="${step}"]`)?.focus();
        setStep(undefined);
    }
    const [restore, setRestore] = useState("");
    const sources = [...(data.private_sources ?? []), ...data.sources];
    const installed = data.installed.includes("contract-notice@1");
    const valid = sampleFields.every(([key]) => /^[1-9]\d{0,2}$/.test(fields[key])) && /^\d{1,3}$/.test(days);
    const base = { revision: latest?.revision ?? 0, draft_id: draft?.id ?? null };
    const adjusting = preview && !preview.issues.length;
    const withdrawn = data.policy?.withdrawn;
    const unavailableRoles = withdrawnChoices(team, withdrawn);
    // Turning the tool off is always possible, so a preset that uses it can be repaired.
    const toolWithdrawn = comparison && !!withdrawn?.includes("notice-change@1");
    const stopped = unavailableRoles.length > 0 || toolWithdrawn || !!withdrawn?.includes("notice-report@1");
    const blocked = busy || !!preview || !valid || name.trim().length < 3;
    const dirty = edited || !!draft;
    const result = !edited && draft?.result;
    function submit(action: "draft" | "test") {
        const input: BuilderInput = {
            name: name.trim(), minimum_days: Number(days), workflow: { instructions: instructions.trim(), team },
            sample: { original: Number(fields.original), amended: Number(fields.amended), ceiling: Number(fields.ceiling),
                missing_schedule: missing },
        };
        write({ action, ...base, input });
    }

    if (!installed) return <section>
        <AgentPageIntro title="Contract Review builder" description="Choose the notice checks, test a sample agreement and save a private version." />
        <div className="agent-paper mx-auto max-w-xl space-y-5 p-7 text-center">
            <p>Add Contract Review to My Agents in LexHub to create a private preset. You can inspect the sample clauses there first.</p>
            <Link className="agent-action" href="/lexhub">Open LexHub <ArrowRight size={16} aria-hidden /></Link>
        </div>
    </section>;

    const recovery = recovering && <NoticeDraftRecovery workspace={workspace} base={data} local={fields}
        unavailable={unavailable} resume={resume} resolve={(latestData, reapplied) => {
            adopt(latestData);
            setFields(reapplied ?? noticeFields(latestData));
            setEdited(!!reapplied);
            setRestore("");
            resume();
        }} />;

    const locked = busy || (!!section && !!adjusting);
    const identityFields = <>
        <div><FieldLabel htmlFor="preset-name">Preset name</FieldLabel>
            <FormTextInput id="preset-name" ref={nameInput} disabled={busy} maxLength={80} placeholder="Supplier notice check" value={name}
                onChange={event => edit({ name: event.target.value })} />
            <p className="mt-1 text-muted-foreground">Use 3–80 characters.</p>
        </div>
        <div><FieldLabel htmlFor="preset-guide">Private reviewer instructions</FieldLabel>
            <ModalTextarea id="preset-guide" disabled={busy} maxLength={500} value={instructions}
                placeholder="Confirm the notice address before sharing." onChange={event => edit({ instructions: event.target.value })} />
            <p className="text-muted-foreground">Shown to you at review time. These notes stay out of the shared report. Leave out client names and secrets.</p>
        </div>
    </>;
    const minimumField = <div><FieldLabel htmlFor="preset-min">Minimum days above the ceiling</FieldLabel>
        <FormTextInput id="preset-min" inputMode="numeric" disabled={locked} maxLength={3} value={days}
            onChange={event => edit({ days: event.target.value })} />
        <p className="mt-1 text-muted-foreground">Use 0 to always prepare a report. Use 1 for any excess.</p>
    </div>;
    const toolNote = toolWithdrawn && <p role="alert">An administrator has withdrawn the change from the original period. Turn it off to continue.</p>;
    const comparisonField = <>
        <label className="flex items-center gap-2"><input type="checkbox" className={TABLE_CHECKBOX_CLASS}
            checked={comparison} disabled={locked || (!comparison && !!withdrawn?.includes("notice-change@1"))}
            onChange={event => edit({ comparison: event.target.checked })} />
            Include change from the original notice period</label>
        {toolNote}
    </>;
    const sampleTest = <>
        <fieldset disabled={busy} className="agent-sample grid min-w-0 gap-3">
            <legend className="mb-3 text-[13px] font-medium text-[var(--workspace-accent)]">Synthetic example · no Matter data</legend>
            {sampleFields.map(([key, label]) => <div key={key}>
                <FieldLabel htmlFor={"sample-" + key}>{label}</FieldLabel>
                <FormTextInput id={"sample-" + key} inputMode="numeric" maxLength={3} value={fields[key]}
                    onChange={event => edit({ [key]: event.target.value })} />
            </div>)}
            <label className="col-span-full flex items-center gap-2"><input type="checkbox" className={TABLE_CHECKBOX_CLASS}
                checked={missing} onChange={event => edit({ missing: event.target.checked })} />A schedule is missing</label>
        </fieldset>
        {!valid && <p role="alert">Use 1–999 whole days for each sample term and 0–999 for the minimum.</p>}
        {section && unavailableRoles.length > 0 && <p role="alert">An administrator has withdrawn {unavailableRoles.join(" and ")}. <Link className={link} href={buildAgentProfileTabPath("skills")}>Choose another specialist</Link>.</p>}
        {section && toolWithdrawn && <p role="alert">An administrator has withdrawn the change from the original period. <Link className={link} href={buildAgentProfileTabPath("tools")}>Turn it off in Tools</Link>.</p>}
        <div className="flex flex-wrap gap-2">
            <PillButtonUI tone="white" disabled={blocked || (!edited && !!draft)} onClick={() => submit("draft")}>Save private draft</PillButtonUI>
            <PillButtonUI tone={result ? "white" : "black"} className={result ? undefined : "agent-action"} disabled={blocked || stopped} onClick={() => submit("test")}><Play size={14} aria-hidden /> Test example</PillButtonUI>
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
            <PillButtonUI tone="black" className="agent-action" disabled={busy || stopped || !!preview || !result || result.status !== "passed"}
                onClick={() => draft && write({ action: "save", ...base, draft_id: draft.id })}>Save private version</PillButtonUI>
            {edited ? <PillButtonUI tone="white" disabled={busy} onClick={reset}>Discard changes</PillButtonUI>
                : draft && <PillButtonUI tone="white" disabled={busy}
                onClick={() => write({ action: "discard", ...base, draft_id: draft.id })}>Discard private draft</PillButtonUI>}
        </div>
    </>;
    const savedVersions = <>
        {!latest ? <p>Save a version to copy its settings to a private or saved review. Each Matter still needs its own evidence test and sharing decision.</p> : <>
            <p className="font-medium">{latest.name} · Version {latest.revision}</p>
            <p>Minimum excess · {latest.minimum_days} days</p>
            {latest.workflow && <p>{draftingNames[latest.workflow.team.drafting]} · {criticNames[latest.workflow.team.critic]}</p>}
            {latest.state && latest.state !== "released" ? <p>This version is {latest.state}. {section
                ? <><Link className={link} href={buildAgentProfileTabPath("versions")}>Open Versions</Link> to use it or another one.</> : "Save a new version to copy it."}</p>
                : sources.length ? <NoticeCopy preset={latest} sources={sources} change={change} busy={busy || !!preview || dirty} />
                : <p>No eligible review yet. <Link className={link} href="/agents?view=overview&start=contract">Start a Contract Review</Link> and return here when the private report is ready. No sharing is required.</p>}
            {preview ? <p>Finish the preview before copying or restoring.</p>
                : dirty && <p>Save a new version or discard the draft before copying or restoring.</p>}
            {section ? <p><Link className={link} href={buildAgentProfileTabPath("versions")}>See all versions</Link></p>
                : data.versions.length > 1 && <>
                <FieldLabel htmlFor="preset-history">Previous versions</FieldLabel>
                <select id="preset-history" disabled={busy || !!preview || dirty} value={restore}
                    className={FORM_CONTROL_GLASS_CLASS + " h-10"} onChange={event => setRestore(event.target.value)}>
                    <option value="">Choose an earlier version</option>
                    {data.versions.slice(1).filter(version => version.state !== "suspended" && version.state !== "withdrawn").map(version => <option value={version.id} key={version.id}>
                        {version.revision} · {version.name} · {version.minimum_days} days
                    </option>)}
                </select>
                <PillButtonUI tone="white" disabled={busy || !!preview || dirty || !restore}
                    onClick={() => write({ action: "restore", revision: latest.revision, preset_id: restore })}>
                    Restore as new version
                </PillButtonUI>
            </>}
        </>}
    </>;
    const describeTask = <NoticeTask days={days} team={team} busy={busy} preview={preview} review={setPreview}
        apply={(nextDays, nextTeam) => {
            edit({ days: nextDays, ...nextTeam, comparison: !!nextTeam.comparison });
            if (section) setApplied(true);
            else setDescribe(false);
            focusEditor();
        }} />;
    const status = edited ? "Unsaved changes" : draft ? "Private draft" : latest ? "Private version " + latest.revision : "New private preset";

    const teamFields = (only?: "drafting" | "critic") => <NoticeTeamFields team={team} attempts={false} only={only} disabled={locked} withdrawn={withdrawn}
        change={next => edit({ ...next, comparison: !!next.comparison })} />;
    const attemptsField = <AttemptsField team={team} disabled={locked} change={next => edit({ max_passes: next.max_passes })} />;
    const evidenceList = <ToolListGroup title="Required evidence" desc="A review cannot start until all three are chosen in the Matter."
        rows={requiredEvidence.map(row => <ItemRow key={row.title} {...row} tag="Required" />)} />;
    const steps = {
        evidence: { icon: Files, name: "Matter evidence", body: evidenceList },
        check: { icon: FileCheck2, name: "Evidence Review", body: <p>Checks the two notice clauses you select. This step has no settings.</p> },
        compare: { icon: BookOpenCheck, name: "Contract Review", body: <>
            <p>Compares the amendment with your playbook limit.</p>{comparisonField}
        </> },
        rule: { icon: Split, name: "Report rule", body: <>
            <p>Decides whether a report is prepared. The conditions are checked from top to bottom.</p>{minimumField}
            <p className="text-muted-foreground">A reported missing schedule also stops the review when Completeness Review is the review specialist.</p>
        </> },
        draft: { icon: FilePenLine, name: draftingNames[drafting], body: teamFields("drafting") },
        critic: { icon: ListChecks, name: criticNames[critic], body: <>{teamFields("critic")}{attemptsField}</> },
        decision: { icon: UserRoundCheck, name: "Your decision", body: <p>The report stays private unless you choose to share it. This step cannot be removed.</p> },
    };
    const testPage = <>
        {name.trim().length < 3 && <p><Link className={link} href={buildAgentProfileTabPath("instructions")}>Name the preset</Link> to run the test.</p>}
        {!/^\d{1,3}$/.test(days) && <p><Link className={link} href={buildAgentProfileTabPath("guardrails")}>Correct the minimum days</Link> to run the test.</p>}
        <section className="agent-paper space-y-4"><h3>Test with sample terms</h3>{sampleTest}</section>
        <section className="agent-paper space-y-4"><h3>Use a saved version</h3>{savedVersions}</section>
    </>;
    const openStep = section === "visual" && step ? steps[step] : undefined;

    if (section) return <>{recovery}<div hidden={recovering} className="[overflow-wrap:anywhere]">
        <AgentProfileView active={section} name={name.trim() || "New Contract Review preset"} headingRef={heading}
            status={<p className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground" role="status">
                <LockKeyhole size={14} aria-hidden />{status}
            </p>}
            notice={validation ? <p role="alert">{validation}</p>
                : applied && <p role="status" className="agent-example rounded-xl px-4 py-3">
                    Changes applied. <Link className={link} href={buildAgentProfileTabPath("test")}>Test the example</Link> before saving a version.
                </p>}
            builder={describeTask} builderOpen={describe} disabled={busy || !!preview}
            onToggleBuilder={() => {
                setStep(undefined);
                setDescribe(open => !!openStep || !open);
            }}
            detail={openStep && <PreviewEditor headingRef={stepHeading} icon={openStep.icon} name={openStep.name} onClose={closeStep}>
                {openStep.body}
            </PreviewEditor>}
            // The step panel shows the same fields as the other pages, so only one set is on the page.
            pages={section === "visual" ? { ...emptyPages, test: testPage, visual: <>
                <NoticeCanvas days={days} team={team} result={result} selected={step} select={setStep} disabled={busy || !!preview} />
                <p className="text-muted-foreground">{result ? "Highlighted steps show your last sample test, which "
                    + (result.status === "passed" ? "would prepare a report. " : result.status === "missing_schedule"
                        ? "stopped at the missing schedule. " : "was below the minimum. ")
                    : "Test the example to see which path it takes. "}
                    <Link className={link} href={buildAgentProfileTabPath("test")}>Open Test & Save</Link></p>
            </> } : {
                visual: null,
                instructions: identityFields,
                knowledge: evidenceList,
                skills: <>
                    <ToolListGroup title="Always on" rows={fixedSkills.map(row => <ItemRow key={row.title} {...row} tag="Fixed" />)} />
                    {teamFields()}
                </>,
                tools: <>
                    {toolNote}
                    <NoticeTools team={team} withdrawn={withdrawn} disabled={locked} change={next => edit({ comparison: next })} />
                </>,
                guardrails: <>
                    {minimumField}
                    {attemptsField}
                    <ToolListGroup title="Locked" desc="These apply to every Contract Review preset."
                        rows={lockedRules.map(row => <ItemRow key={row.title} {...row} tag="Locked" />)} />
                </>,
                test: testPage,
                versions: <NoticeVersions key={data.version_events?.[0]?.id + "-" + data.firm?.mine[0]?.id} data={data} busy={busy} blocked={!!preview || dirty} write={write} />,
            }} />
    </div></>;

    // Keep the editor mounted so the private task description survives a failed save.
    return <>{recovery}<section hidden={recovering} className="space-y-5 [overflow-wrap:anywhere]">
        {validation && <p role="alert">{validation}</p>}
        <AgentPageIntro title="Contract Review builder" description="Test the rule here. To reuse it, choose a private or saved notice review in the Matter. You can keep the report private.">
            <p className="inline-flex items-center gap-2 text-[13px] font-medium" role="status">
                <LockKeyhole size={14} aria-hidden />
                {status}
            </p>
        </AgentPageIntro>
        <div className="agent-studio">
            <button type="button" className="agent-chip mb-2" aria-expanded={describe} disabled={busy || !!preview}
                onClick={() => setDescribe(open => !open)}>{describe ? "Hide description" : "Describe changes"}</button>
            <div hidden={!describe}>
                {describeTask}
            </div>
        </div>
        <div className="agent-studio grid items-start gap-5 @4xl:grid-cols-2">
            <div className="min-w-0 space-y-5">
                <section className="agent-paper space-y-4">
                    <h3><span>1</span>Define the review</h3>
                    {identityFields}
                </section>
                {!adjusting && <section className="agent-paper space-y-4">
                    <h3><span>2</span>Choose steps</h3>
                    <p>Check both pinned clauses against the playbook ceiling.</p>
                    {minimumField}
                    {comparisonField}
                    <NoticeTeamFields team={team} change={next => edit({ ...next, comparison: !!next.comparison })} disabled={busy} withdrawn={withdrawn} />
                </section>}
            </div>
            <div className="min-w-0 space-y-5">
                <section className="agent-paper space-y-4">
                    <h3><span>3</span>Test with sample terms</h3>
                    {sampleTest}
                </section>
                <section className="agent-paper space-y-4">
                    <h3><span>4</span>Use a saved version</h3>
                    {savedVersions}
                </section>
            </div>
        </div>
    </section></>;
}
