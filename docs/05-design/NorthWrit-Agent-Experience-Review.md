# NorthWrit agent experience review

27 December 2026 · Phase 6B · Reviewed revision `1c20e27` · Findings at the reviewed revision

**Follow-up.** The [Phase 6B implementation](../07-implementation/NorthWrit-Phase-6B-Agent-Builder.md) addresses these six findings. Private reuse now starts from inspected evidence in a review awaiting a decision. It still requires a prepared review. The findings below describe the original behavior.

**Pause new Agent Builder sections.** A lawyer should be able to answer one question confidently. Does the amendment exceed the client's notice limit, by how much, and where can I verify it? NorthWrit already has a useful answer. The front door promises a wider review and the return path can suggest the wrong history.

Keep the current workspace design and the separate **Agents** and **LexHub** destinations. Spend the next iteration on task selection, draft protection and a trustworthy return to work.

## Fix before expanding

| Priority | Reproduce | Decision and acceptance condition |
| --- | --- | --- |
| First · Task scope · AG02 | In Agents, select Alder & Finch. Try each of the three suggested tasks, then type “Check the audit rights in the agreement.” All four offer the same notice intake. “Review termination liability.” offers Assistant. [Matching](../../apps/web/src/app/components/agents/AgentOverview.tsx#L41-L43) · [Destinations](../../apps/web/src/app/components/agents/starters.ts) | **Remove** the three overlapping prompts. Offer **Compare notice periods** once. Require explicit notice intent or skill selection. For unrelated requests explain the limit and offer Assistant without forwarding text. For “Compare the notice periods and email the supplier”, identify the unsupported send and require a separate choice to proceed with the comparison alone. |
| First · Draft protection · AG02, AG05 | Type “Keep this instruction for the review.” Select **Compare agreements**. The [suggestion](../../apps/web/src/app/components/agents/AgentOverview.tsx#L168-L174) replaces the text immediately. The [skill picker](../../apps/web/src/app/components/agents/AgentOverview.tsx#L57-L62) already preserves free text. | **Keep** the user's wording and Matter when choosing a skill. Only fill an empty composer automatically. Verify switching, dismissing and retrying with a keyboard and on a narrow screen. Keep the existing two-tab Builder recovery work in scope. |
| First · Run identity · AG02, AG04 | Open My Agents with a “Supplier notice” preset and a more recent Contract Review in Cedar Trading. “Latest run · Cedar Trading” appears beneath the preset. The [card](../../apps/web/src/app/components/agents/StarterCatalog.tsx#L61-L79) matches the agent type. [Recent activity](../../apps/api/migrations/20261223_02_agent_builder.sql#L364-L378) lacks a preset version link. | **Redesign** the return path. Show “Latest Contract Review · Cedar Trading” in activity, separate from the preset. Only show a version-specific run when an authorized launch record proves the association. Test with two Matters, two versions and a newer unrelated run. Revoke access and verify the link disappears and the server denies access. |

These are selection and presentation problems. The Overview explicitly says [nothing has been sent](../../apps/web/src/app/components/agents/AgentOverview.tsx#L154-L165). The review found no evidence of an email being sent or unauthorized access.

## Make the workflow shorter

**Agents · Start or resume work.** Lead with the available task, selected Matter and required evidence. Show the two pinned clauses and the playbook limit beside the result. Keep private review, expiry, cancellation, explicit sharing and separate Folio approval. Keep Runs and Approvals easy to reach. Put specialist settings in the relevant review setup and retain links to existing Teams and Resources pages.

**Agent Builder · Save a method.** [Three settings](../../apps/web/src/app/lib/noticeProposal.ts) can be changed through supported sentences. The preview repeats editable fields above the [regular form and test](../../apps/web/src/app/components/agents/NoticeStudio.tsx#L82-L161). At 390 px wide the preview state occupied 3,340 px in a 696 px scrolling area. A lawyer changing a threshold should see its effect without reconciling two forms.

- **Simplify** to one editable set of values with the example result alongside or directly below. Offer **Describe changes** on demand. Keep the before/after comparison, explicit Apply and Cancel, and mandatory retest after edits. Distinguish a rule simulation from live analysis.
- **Keep** the Builder's refusal to apply a mixed request that includes sending email. Match that clarity at intake. Preserve private reviewer notes separately from the report.

**LexHub · Decide whether a method fits.** With one installed starter outside the research pilot, [Discover, Agents and Installed](../../apps/web/src/app/components/agents/StarterCatalog.tsx#L35-L48) all returned Contract Review. Discover and Agents share the same inventory. Installed is a real subset. **Remove** the duplicate catalog tab, retain an Installed filter and preserve existing URLs. Put the example and procedure together. Use **Add to My Agents** for the personal shortcut. Never imply that adding it opens files, grants permissions or runs a review. Keep Research Memo restricted to its eligible pilot.

## Decide how reuse should work

**AG04, AG09 · A new Matter is the critical case.** A saved version cannot be copied directly to a new Matter. The [copy picker](../../apps/web/src/app/components/agents/NoticeStudio.tsx#L162-L184) lists up to 25 eligible [completed reviews without a setup](../../apps/api/migrations/20261223_02_agent_builder.sql#L379-L382). For an ordinary notice review, [completion](../../apps/api/migrations/20261223_02_agent_builder.sql#L89-L104) follows an explicit [save that shares the draft with Matter readers](../../apps/web/src/app/components/projects/NoticeRuns.tsx#L158-L166).

**Now** — Explain the prerequisite before setup. Distinguish starting a standard review from copying a preset. Let the lawyer leave without sharing anything. Never suggest sharing a report solely to unlock a preset.

**Rebuild only after a scope decision** — If first-use reuse is required, let a lawyer select current document versions and a playbook rule directly for a private Matter draft. Copy settings only. Check edit rights and evidence freshness on the server, require a fresh test and explicit enablement, and keep sharing separate. This would change the [approved copy prerequisite](../07-implementation/NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#copying-into-a-matter). Retain the existing constraint until that decision.

## How to verify the next iteration

1. Ask a reviewer unfamiliar with the setup to compare 30 original days, 47 amended days and a 45-day limit. They should identify **17 days added** and **2 days over the limit**, open all three sources and name who can read the report before and after saving.
2. Repeat with an unrelated task and a mixed request. Require zero silent substitutions, lost instructions, unintended runs or disclosures. Test cancel and recovery on desktop and mobile.
3. Return through My Agents, identify the correct Matter and version, then try a fresh Matter. Verify the prerequisite is clear before any sharing decision. Exercise two-tab conflicts, denied access and persistence through the [Phase 6 checks](../07-implementation/NorthWrit-Phase-6-Implementation-Plan.md#advanced-agent-builder-delivery-order).

**Evidence limits.** Chromium rendered the repository components at 1440 × 900 and 390 × 844 with synthetic identity, Matters, library and activity. The exercise inspected link targets, text replacement, Builder preview and layout. Navigation and services were stubbed. The sharing prerequisite comes from code inspection. Authenticated execution, live inference and usability sessions with lawyers were outside this review. The steps above are proposed tests.

**Research basis.** Public descriptions reviewed on 27 December 2026. [Harvey](https://www.harvey.ai/platform/agents) and [Clio](https://www.clio.com/features/legal-ai-software/) informed the emphasis on evidence and human decisions (AG02–03). [Legora](https://legora.com/product/skills) and [Filevine](https://www.filevine.com/lois/) informed the distinction between a reusable method and its execution (AG04–05). These sources inform requirements only. No competitor product was tested.
