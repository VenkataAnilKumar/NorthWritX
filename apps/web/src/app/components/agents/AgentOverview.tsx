"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, BookOpen, ChevronRight, Files, FileText, FolderOpen, Slash, X } from "lucide-react";
import type { AgentLibrary } from "@northwrit/contracts";
import { WorkspaceGreeting, WorkspaceWaves } from "../shared/WorkspaceGreeting";
import { MatterDirectory } from "./MatterDirectory";
import { runPath } from "./AgentActivity";
import { activityLabel } from "./RunSummary";
import { agentStarters } from "./starters";

// Only infer a complete, supported request. A shared noun such as
// "agreement" is not consent to narrow a different task to a notice check.
const noticeRequest = /^(?:please )?(?:compare|review|check) (?:the )?(?:amended )?notice(?: (?:periods?|clauses?))?(?: against (?:the |my )?playbook(?: limit)?| in (?:the )?agreement and (?:the )?amendment)?[.?]?$/i;
const disclosureRequest = /\b(?:e-?mail|send|share|forward|publish|notify|deliver)\b/i;

type Matter = { id: string; name: string };
type Panel = "context" | "skills" | "plan" | null;

const contextTrigger = /(^|\s)@$/;
const skillTrigger = /(^|\s)\/$/;

export function AgentOverview({ data, autoFocus }: { data?: AgentLibrary; autoFocus: boolean }) {
    const input = useRef<HTMLTextAreaElement>(null);
    const options = useRef<HTMLDivElement>(null);
    const hintId = useId();
    const [selectedSkill, setSelectedSkill] = useState<string>();
    const [task, setTask] = useState("");
    const [matter, setMatter] = useState<Matter>();
    const [sourceId, setSourceId] = useState<string>();
    const [panel, setPanel] = useState<Panel>(null);
    const source = data?.sources.find(row => row.id === sourceId && row.project_id === matter?.id);
    const path = matter ? "/projects/" + encodeURIComponent(matter.id) : "";
    const skills = agentStarters(path, !!data?.memo_project && data.memo_project === matter?.id);
    const request = task.trim().replace(/\s+/g, " ");
    const selection = skills.find(item => item.id === selectedSkill);
    const match = skills.find(item => item.skill.toLowerCase() === request.toLowerCase()
        || (item.id === "research-ai@1" && item.name.toLowerCase() === request.toLowerCase()));
    const skill = sourceId ? skills[0] : selection ?? match ?? (noticeRequest.test(request) ? skills[0] : undefined);
    const mixed = disclosureRequest.test(request) && /\bnotice\b/i.test(request);

    function selectTask(value: string) {
        setTask(value);
        setPanel(null);
        input.current?.focus();
    }
    function choose(context: Matter, run?: string) {
        setMatter(context);
        setSourceId(run);
        if (run || (matter && matter.id !== context.id)) setSelectedSkill(undefined);
        const draft = task.replace(contextTrigger, "$1");
        selectTask(run && !draft.trim() ? skills[0].skill : draft);
    }
    function chooseSkill(item: typeof skills[number], fromPicker = true) {
        const draft = fromPicker ? task.replace(skillTrigger, "$1") : task;
        const keepDraft = draft.trim();
        setSelectedSkill(keepDraft ? item.id : undefined);
        if (item.id !== "contract-notice@1") setSourceId(undefined);
        selectTask(keepDraft ? draft : item.skill);
    }
    function toggle(next: Panel) {
        setPanel(current => current === next ? null : next);
    }
    return <section aria-label="Workspace overview">
        <div className="workspace-welcome px-4 pb-2">
            <WorkspaceWaves />
            <WorkspaceGreeting />
            <p className="mb-8 mt-3 text-base text-[var(--workspace-secondary)]">What would you like your agent to work on?</p>
            <div className="mx-auto max-w-[812px]" onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape" && panel) {
                    setPanel(null);
                    input.current?.focus();
                }
            }}>
                <form className="workspace-composer agent-command" onSubmit={event => {
                    event.preventDefault();
                    setPanel(!task.trim() && !sourceId && !selectedSkill ? "skills" : !matter ? "context" : "plan");
                }}>
                    <textarea ref={input} autoFocus={autoFocus} value={task} maxLength={500} rows={2}
                        className="block w-full bg-transparent outline-none placeholder:text-muted-foreground"
                        placeholder="Describe your task. Use @ for sources or / for skills…"
                        aria-label="Describe your task" aria-describedby={hintId}
                        onKeyDown={event => {
                            const field = event.currentTarget;
                            if (event.key !== "ArrowDown" || event.nativeEvent.isComposing ||
                                event.shiftKey || event.ctrlKey || event.metaKey || event.altKey ||
                                field.selectionStart !== task.length || field.selectionEnd !== task.length) return;
                            const option = options.current?.querySelector<HTMLElement>("[data-task-option], input[type=search]");
                            if (option) {
                                event.preventDefault();
                                option.focus();
                            }
                        }}
                        onChange={event => {
                            const value = event.target.value;
                            setTask(value);
                            setSelectedSkill(undefined);
                            setPanel(contextTrigger.test(value) ? "context" : skillTrigger.test(value) ? "skills" : null);
                        }} />
                    <span className="sr-only" id={hintId}>Type @ for sources or / for skills. Press Down Arrow to enter the options, or Escape to close.</span>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button type="button" className="agent-chip max-w-full" aria-expanded={panel === "context"} onClick={() => toggle("context")}>
                            <FolderOpen size={16} aria-hidden /><span className="min-w-0">{matter?.name || "Choose a Matter"}</span>
                        </button>
                        <button type="button" className="agent-chip" aria-expanded={panel === "skills"} onClick={() => toggle("skills")}>
                            <Slash size={15} aria-hidden /> Skills
                        </button>
                        <button className="agent-action ms-auto size-10 !p-0" aria-label="Review task" title="Review task">
                            <ArrowUp size={20} aria-hidden />
                        </button>
                    </div>
                    {selection && !sourceId && <div className="mt-2 flex items-center gap-2 text-xs">
                        Skill · {selection.skill}
                        <button type="button" aria-label="Remove selected skill" onClick={() => {
                            setSelectedSkill(undefined);
                            selectTask(task);
                        }}><X size={16} aria-hidden /></button>
                    </div>}
                    {source && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        Saved Contract Review · {new Date(source.created_at).toLocaleString()}
                        <button type="button" aria-label="Remove saved review" onClick={() => {
                            setSourceId(undefined);
                            setSelectedSkill(undefined);
                            selectTask(task);
                        }}><X size={16} aria-hidden /></button>
                    </div>}
                </form>
                {panel && <div ref={options} className="mt-4 space-y-3 rounded-2xl border border-border bg-app-surface p-4 text-left">
                    <button type="button" className="float-right p-1" aria-label="Close task options" onClick={() => selectTask(task)}>
                        <X size={16} aria-hidden />
                    </button>
                    {panel === "context" && <>
                        {!!data?.sources.length && <div className="space-y-2">
                            <h3 className="font-medium">Reuse a saved review</h3>
                            {data.sources.map(row => <button type="button" data-task-option key={row.id}
                                className="block w-full rounded-lg p-2 text-left hover:bg-app-surface-active"
                                onClick={() => choose({ id: row.project_id, name: row.matter }, row.id)}>
                                {row.matter} · {new Date(row.created_at).toLocaleString()}
                            </button>)}
                        </div>}
                        <MatterDirectory onPick={choose} />
                    </>}
                    {panel === "skills" && <>
                        <h3 className="font-medium">Available skills</h3>
                        {skills.map(item => <button type="button" data-task-option key={item.id}
                            className="block w-full rounded-lg p-2 text-left hover:bg-app-surface-active"
                            onClick={() => chooseSkill(item)}>
                            <strong>{item.skill}</strong><span className="block text-muted-foreground">{item.purpose}</span>
                        </button>)}
                    </>}
                    {panel === "plan" && <div role="status" className="space-y-2">
                        {sourceId && !source ? <p>This saved review is unavailable. Choose a current source.</p>
                            : mixed && !selection ? <>
                                <p>This skill can compare notice periods. It cannot send or share a report.</p>
                                <button type="button" className="agent-action" onClick={() => chooseSkill(skills[0], false)}>
                                    Compare notice periods only
                                </button>
                            </> : skill && matter ? <>
                                <h3 className="font-medium">{skill.name} · {matter.name}</h3>
                                {skill.id === "contract-notice@1" && <p>This checks notice periods against a playbook limit. It cannot contact the supplier.</p>}
                                <p>{source ? "Open the saved evidence in Agent Builder and test it before enabling a private run." : skill.inputs}</p>
                                <p>{skill.output}</p>
                                <p className="text-xs text-muted-foreground">Your text helps select a fixed skill locally. No instructions or documents have been sent.</p>
                                <Link className="agent-action" prefetch={false} href={source
                                    ? path + "/agents?view=builder&source=" + encodeURIComponent(source.id) : skill.href}>
                                    {source ? "Open saved setup" : "Continue to " + skill.name}<ArrowRight size={15} aria-hidden />
                                </Link>
                            </> : <p>No matching skill. Choose a specific skill or <Link className="underline" href="/assistant">open Assistant</Link> for a different task.</p>}
                    </div>}
                </div>}
                {!selection && !sourceId && !(panel === "plan" && (skill || mixed)) && <div className="mt-6 flex justify-center">
                    <button type="button" className="agent-chip" onClick={() => chooseSkill(skills[0], false)}>
                        <Files size={17} aria-hidden />Compare notice periods
                    </button>
                </div>}
            </div>
        </div>
        <div className="mx-auto mt-[clamp(30px,6vh,74px)] max-w-[862px] px-5 pb-8 sm:px-[25px]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-[26px] leading-tight">Recent work</h2>
                <Link className="flex items-center gap-2 text-[13px] font-medium text-[var(--workspace-accent)] hover:underline" href="/agents?view=runs">
                    Recent runs <ArrowRight size={16} aria-hidden />
                </Link>
            </div>
            {!data ? <p className="text-muted-foreground">Recent work appears when the workspace is available.</p> :
                !data.recent.length ? <p className="border-t border-border py-4 text-muted-foreground">Your private reviews will appear here.</p> :
                data.recent.slice(0, 3).map(row => {
                    const memo = row.agent === "memo";
                    const Icon = memo ? BookOpen : FileText;
                    return <Link key={row.id} href={runPath(row)} prefetch={false}
                        className="agent-recent flex flex-wrap items-center gap-3 border-t border-border px-1.5 py-3.5 hover:bg-app-surface-hover">
                        <span className="agent-file" data-memo={memo}><Icon size={18} aria-hidden /></span>
                        <span className="min-w-0 flex-1 font-medium">{memo ? "Research Memo" : "Contract Review"}
                            <span className="block text-xs font-normal text-muted-foreground">{row.matter} · {new Date(row.created_at).toLocaleString()}</span>
                        </span>
                        <span className="flex items-center gap-2 text-xs text-[var(--workspace-secondary)]">
                            {row.pending && <span aria-hidden className="size-2 rounded-full bg-amber-600" />}
                            {activityLabel(row)}<ChevronRight size={15} aria-hidden />
                        </span>
                    </Link>;
                })}
            {data && <h2 className="mt-16 mb-3 font-serif text-2xl">Your workspace</h2>}
            {panel !== "context" && <MatterDirectory />}
        </div>
    </section>;
}
