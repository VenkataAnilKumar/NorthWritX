# Advanced Agent Builder feature map

**Agents → Agent Builder.** The December 27, 2026 review started from NorthWrit commit `780f46c`. The first authoring increment now covers private notice presets. A lawyer who repeats a supplier notice review should be able to describe the task once, inspect what the agent will do, test it and reuse it safely in another Matter.

The [current builder](NorthWrit-Phase-6B-Agent-Builder.md) supports a private Contract Review preset. The Ontario Research Memo has a separate [pilot workflow](NorthWrit-Phase-6B-Live-Research-Memo.md). Installing that starter does not make the memo editable in Agent Builder.

## Workspace placement

The [Phase 6B workspace plan](NorthWrit-Phase-6B-Workspace-Plan.md#from-the-sidebar-to-a-private-preset) defines the proposed entry points. The table below retains the names of current controls where it describes working behavior.

| Target entry | Requirement | Check before release |
| --- | --- | --- |
| Agent Inbox → Approvals | AG02–03 | Open the exact run and source revision. A completed decision disappears from both counts. |
| My Agents → Create agent → Agent Builder | AG04–05, AG09 | Preserve one personal installation and reopen the tested private version. Keep Matter evidence out of the reusable definition. |
| Legal Teams | AS05, AG10 | Verify the role handoff, attempt limit and human decision on the bounded workflow. |
| LexHub → Agents or Legal Skills | AG04, AS05 | Show only eligible entries. Installation leaves account and Matter permissions unchanged. |
| Apps, MCP Servers and Connected Apps | CN02, CN04–05 in 6C | Recheck the selected operation, connection and user at dispatch. Deny expired or revoked access. |

## Feature map

Each row pairs a user action with the closest existing NorthWrit implementation. **Working** applies only to the stated scope. **Partial** means the user can perform part of the proposed action. **Planned** identifies a missing builder capability, even when an adjacent service exists. Priorities follow the [feature register](NorthWrit-Feature-Disposition.md). The [Phase 6 acceptance plan](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) also requires bounded demonstrations of AG09 and AG10 in 6B.

| User action | NorthWrit today and code to reuse | Reference pattern | Next acceptance test |
| --- | --- | --- | --- |
| **1. Describe a task** · AG05 P1 | **Partial.** [Agent Builder](../../apps/web/src/app/components/agents/NoticeTask.tsx) turns supported notice sentences into an editable proposal. [Overview](../../apps/web/src/app/components/agents/AgentOverview.tsx) still selects a fixed procedure. | [Clio](https://www.clio.com/features/legal-ai-software/) describes building a workflow in plain language. [LobeHub changes](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/packages/builtin-tool-agent-builder/src/client/Render/components/ConfigDiffView.tsx) show prior and proposed values. | Generate an editable proposal from a supported task. Flag ambiguity, show changes and require confirmation. A proposal alone saves nothing and starts no run. |
| **2. Set identity and instructions** · AG05 P1 | **Partial.** [NoticeStudio](../../apps/web/src/app/components/agents/NoticeStudio.tsx) accepts a name and private guidance. [The API](../../apps/api/src/modules/agent-library/agentLibrary.service.ts) limits guidance to 500 characters. | [LobeHub builder manifest](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/packages/builtin-tool-agent-builder/src/manifest.ts) separates configuration and prompt updates. | Distinguish the agent's task, specialist role and reviewer-only notes. Confirm a private note never enters the model request, shared report or export. |
| **3. Choose a model** · AG05 P1 | **Planned.** [Configured models](../../apps/api/src/modules/models/models.service.ts) are discoverable elsewhere. Notice checks use rules. The memo pilot has a fixed route. | [LobeHub model picker](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/packages/builtin-tool-agent-builder/src/client/Render/GetAvailableModels.tsx) groups available models by provider. | Offer only permitted routes for model-backed steps. Show the processing boundary before sending. Revoke the selected route after testing and verify no request or silent fallback occurs. |
| **4. Select knowledge and inputs** · AG05 P1 | **Partial.** [Draft intake](../../apps/web/src/app/components/projects/DraftNoticeReview.tsx) binds two clauses and a rule. [Evidence evaluation](../../apps/api/src/modules/work-products/workProducts.noticeReview.ts) checks the actual review. | [Harvey Agents](https://www.harvey.ai/platform/agents) combines playbooks and knowledge. Clio keeps work in Matter context. | Define required source types in the reusable setup. Choose authorized versions in the destination Matter. Reject mismatched or withdrawn sources before execution. |
| **5. Assign specialists and Skills** · AS05 P1 | **Partial.** [Resources](../../apps/web/src/app/components/agents/StarterCatalog.tsx) explains eligible skills. [Teams](../../apps/web/src/app/components/agents/NoticeTeam.tsx) offers fixed drafting and review choices. | [Legora Skills](https://legora.com/product/skills) packages a repeatable working method. | An administrator assigns a named specialist a versioned Skill, allowed instructions, sources and tools. Inspect the pinned handoff. Withdraw the Skill and block its next use. |
| **6. Configure steps and output** · AG05 P1, AG10 P2 | **Partial.** [NoticeTeam](../../apps/web/src/app/components/agents/NoticeTeam.tsx) previews the sequence. [The critic](../../apps/api/src/modules/work-products/workProducts.noticeReview.ts) checks the draft. | [OpenAI Agents SDK handoffs](https://github.com/openai/openai-agents-js/blob/f0012518a026788c21598f6ca62fb8d8f7a7755f/packages/agents-core/src/handoff.ts) allow input filtering between roles. | Edit supported steps and their inputs, with required checks locked. Pass only selected evidence. Reject an unsupported claim, a missing required check and an exhausted attempt budget. |
| **7. Set tool permissions** · AS05, AG05 P1 | **Planned.** [Current contracts](../../packages/contracts/index.d.ts) and the agent library allow fixed choices. The [chat approval service](../../apps/api/src/modules/chat/engine/tools/connectorApprovals.ts) handles a different execution path. | [Tool enablement and approval](https://github.com/openai/openai-agents-js/blob/f0012518a026788c21598f6ca62fb8d8f7a7755f/packages/agents-core/src/tool.ts) are separate decisions. | Allow only an approved internal operation for the specialist. Reject unlisted operations at the API and worker. External connections have a separate 6C gate. |
| **8. Require human decisions** · AG02, AG03 P0 | **Partial.** [Approvals](../../apps/web/src/app/components/agents/ActivityWorkspace.tsx) reopens private runs. [Sharing a report](../../apps/web/src/app/components/projects/NoticeRuns.tsx) and [Folio approval](../../apps/web/src/app/components/projects/DraftApprovalReview.tsx) are separate. | [LobeHub intervention states](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/packages/types/src/agent/agentIntervention.ts) and [SDK resume decisions](https://github.com/openai/openai-agents-js/blob/f0012518a026788c21598f6ca62fb8d8f7a7755f/packages/agents-core/src/runState.ts) distinguish a pending action from its outcome. | Configure permitted reviewer checkpoints. Enforce mandatory gates. Test denial for the wrong reviewer, expired request and changed revision. Reconnect to the same decision and prevent duplicate effects. |
| **9. Test and inspect** · AG05 P1 | **Partial.** [Server tests](../../apps/api/migrations/20261223_02_agent_builder.sql) check synthetic arithmetic and schedule policy. [Matter setup](../../apps/web/src/app/components/projects/AgentBuilder.tsx) separately tests actual evidence. | Clio describes testing before activation. [Dify draft service](https://github.com/langgenius/dify/blob/476ced03e7ca35d0ba4d40beaf732e161941d066/api/services/workflow_service.py) checks for conflicting saves. | Show per-step evidence, failures, elapsed time and measured usage. Distinguish zero model calls from unknown cost. A failed or stale test cannot enable a version. Require live inference evidence for model-backed steps. |
| **10. Save, copy and restore** · AG09 P2 | **Working for private notice versions.** [Version storage](../../apps/api/migrations/20261223_02_agent_builder.sql) and [Matter copies](../../apps/api/migrations/20261221_05_private_notice_agents.sql) keep separate state. Copying requires an eligible private or saved review in the destination Matter. | [Dify history panel](https://github.com/langgenius/dify/blob/476ced03e7ca35d0ba4d40beaf732e161941d066/web/app/components/workflow/panel/version-history-panel/index.tsx) asks for confirmation before restore. | Extend to general definitions. Clone without credentials or grants, restore as a new version, retire older versions for new starts and audit each transition. Running jobs retain their pinned version and recheck access. |
| **11. Install and reuse** · AG04 P1 | **Working for eligible starters.** [LexHub and My Agents](../../apps/web/src/app/components/agents/StarterCatalog.tsx) support Contract Review and the restricted memo pilot. | Harvey's task-oriented agents inform discovery by legal outcome. | Keep repeat installation idempotent. Deny direct links outside the audience. For copied notice presets require a passing destination evidence test and explicit activation. Broader catalog coverage stays open. |

## Builder navigation

These are proposed sections inside **Agents → Agent Builder**. Expose a section when its actions work for the selected starter and the signed-in user. Start with the installed Contract Review template. Keep the eligible Research Memo in its existing pilot.

| Section | Decision | Feature rows |
| --- | --- | --- |
| Overview | Choose a template and name the task. Show the current private version and unsaved changes. | 1, 2, 11 |
| Instructions | Preview how the task changes the setup. Keep private notes separate from specialist instructions. | 1, 2 |
| Models | Choose an allowed provider and model for a model-backed step. Label deterministic work as rule-based. | 3 |
| Knowledge | Specify required evidence and playbooks. Bind actual source versions in the Matter. Memory starts off. | 4 |
| Skills & Tools | Choose permitted specialist roles, Skill versions and operations. | 5, 7 |
| Workflow | Configure supported steps, inputs, handoffs, retry limits and output. | 6 |
| Guardrails | Inspect effective permissions, budgets and mandatory decisions. | 7, 8 |
| Playground | Test, inspect failures and compare versions on the same examples. | 9 |
| Versions | Save, copy and review history. Show lifecycle actions only to authorized users. | 10, 11 |

## Screen design and first delivery

Keep the existing dark teal navigation, light reading surface and single **Agent Builder** tab. Use a guided form with a review panel alongside it. On phones, place the review immediately after the form and return focus to the edited field after inspection. The following labels describe proposed controls.

| Screen | What the lawyer sees | What the product must enforce |
| --- | --- | --- |
| **Describe** | Contract Review, preset name and a separate private notes field. Try “Flag supplier notice periods at least two days above the playbook limit. Show findings only. Include the change from the original.” | Start from an eligible starter. Map only confirmed choices. Ask for missing values. Explain unsupported tasks and retain the text for correction. |
| **Review setup** | Show the current and proposed values for minimum excess, drafting role and original-term comparison. List unchanged settings, required evidence and the private review decision. | Confirm before applying to the editable form. Cancel preserves the prior draft. Show mandatory checkpoints as locked. Omit unavailable tools and models. |
| **Test** | Synthetic terms of 30 days originally, 47 after amendment and a 45-day ceiling. Show the 17-day increase separately from the 2-day excess. | With original-term comparison selected and no missing schedule, the example passes at a minimum excess of 2 and fails at 3. Editing any tested field invalidates the result. A concurrent save offers reload and comparison. |
| **Save private version** | Revision, test outcome, changes and a separate option to copy to an eligible private or saved review. | Reopen after reload. Require fresh evidence testing before activation in the Matter. Saving a definition never shares a report. |

### Task interpretation

The [web parser](../../apps/web/src/app/lib/noticeProposal.ts) uses deterministic rules for up to 1,000 characters. The term matcher in Overview can suggest a starter but cannot establish intent. Match the complete request against supported notice instructions. Accept the optional lead-in “Flag supplier notice periods”, ignore case and surrounding whitespace, and split sentences at periods. Keep the raw text in the current editor only. Do not send it to a model, analytics or the library API. Never populate reviewer notes from it. This decision keeps the first workflow usable without a provider.

| Supported request or condition | Proposal and expected behavior |
| --- | --- |
| “At least two days above the playbook limit” | Set `minimum_days` to 2. Accept positive whole days from 1 to 999. Support digits and the words one through ten. Reserve zero for the explicit choice “always prepare a report”. |
| “Show findings only” or “suggest wording” | Propose `findings-drafting@1` or `work-product-drafting@1` respectively. Preserve the reviewer and retry limit. |
| “Include the change from the original” | Propose `comparison = notice-change@1`. If omitted, preserve the existing choice. With comparison off, show the excess without a change figure. |
| “Two days longer”, “more than two”, conflicting amounts, negated instructions or an unknown clause | Highlight the unresolved phrase, ask for clarification and offer manual editing. Never infer a ceiling from the original term or round a threshold. |
| “Show findings only and email the supplier” | Explain that sending is unsupported. Block the whole proposal. No partial application, tool call, save or run. |

Return proposed fields with their matching phrases, unchanged settings and unresolved text. Keep **Apply changes** unavailable until the user resolves every issue and the proposal contains a change. **Cancel preview** discards the proposal alone. Editing the request or the underlying form invalidates the preview. The lawyer can still use the existing manual editor. Use only the current [library action contract](../../packages/contracts/index.d.ts) for saving and testing. A proposal never supplies a server test result, an authorization grant or a new action type.

### Applying changes and recovering edits

1. **Apply changes** updates local fields only. Route programmatic changes and manual edits through the same invalidation logic in [NoticeStudio](../../apps/web/src/app/components/agents/NoticeStudio.tsx). A button-driven update can bypass a form change event. Clear the visible pass, mark the form dirty and block version save, copy and restore. Do this even when an edit is later reversed. Explicit discard may return to the unchanged stored draft.
2. **Test example** sends the complete structured input, current revision and draft ID through the existing [library API](../../apps/api/src/modules/agent-library/agentLibrary.service.ts). The [database](../../apps/api/migrations/20261223_02_agent_builder.sql) replaces the draft ID on edit or test. Only the latest passing server draft can become a private version. Ignore late responses for an obsolete edit, account or workspace. After a lost response, read the stored draft and compare before retrying.
3. **Private notice draft recovery.** [Compare settings](../../apps/web/src/app/components/agents/NoticeDraftRecovery.tsx) in the open editor. Show only differences between this tab and the latest settings, with the original value alongside each. Offer **Use latest** with discard confirmation when local edits would be lost. **Reapply selected edits** changes the form only. It requires a new test against the latest draft ID and revision. A second conflict starts a new comparison. Test results, approvals and permissions cannot be reapplied.
4. On network failure preserve edits and offer retry. On sign-out, loss of authorization or workspace change clear sensitive state and reject late responses. Never leak a private draft or reviewer note to the next user.

### Copying into a Matter

**Copy to Matter draft** uses the latest saved version. The [picker](../../apps/web/src/app/components/agents/NoticeCopy.tsx) lists up to 25 private reviews awaiting a decision and 25 saved reviews. Each must be an original Contract Review by the same editor in this workspace, without an existing setup. Runs produced by a setup are excluded.

For a private review, selecting a destination reads the current review and displays both clauses, the rule and the deadline. The [copy transaction](../../apps/api/migrations/20261227_01_private_review_reuse.sql) checks the actor, role, preset revision, original run, current evidence and unused setup. A private copy also requires the matching live review checkpoint. The list contains no checkpoint or passages. Copying neither completes the source review nor shares its report. Stopping the source or letting it expire blocks the setup. Retrying the source invalidates its setup test and activation. A separate save to the Matter still requires the original sharing decision.

For a new Matter, choose **Start a Contract Review**. Prepare a private report and return to the builder to inspect the evidence. The editor can cancel before copying. Direct setup from unreviewed documents remains outside this increment.

Show the destination, transferred settings and private reviewer guidance before confirmation. The copy carries no sample approval, credentials, document grants or source text from another Matter. The [Matter editor](../../apps/web/src/app/components/projects/AgentBuilder.tsx) must test against its own pinned evidence before **Enable**. An edit disables the saved setup until retested. Removing the library installation leaves independent copies in place.

## Acceptance and ownership

Follow the [five delivery steps](NorthWrit-Phase-6-Implementation-Plan.md#advanced-agent-builder-delivery-order) in order. The [permission model](NorthWrit-Phase-6-Implementation-Plan.md#permissions-per-agent-version), [evaluation rules](NorthWrit-Phase-6-Implementation-Plan.md#playground-and-evaluation) and [version lifecycle](NorthWrit-Phase-6-Implementation-Plan.md#version-lifecycle-and-audit) define proposed controls. They do not change the permissions of installed starters.

## Where later features belong

| Feature | Destination and phase | Delivery boundary |
| --- | --- | --- |
| Connectors, plugins and external agents | **LexHub → Apps / MCP Servers / Connected Apps**, **Agent Builder → Skills & Tools** · 6C, CN02 P1, CN04 and CN05 P2 | [LobeHub plugin confirmation](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/packages/builtin-tool-agent-builder/src/client/Intervention/InstallPlugin.tsx) informs the permission preview. Separate installation, assignment, per-operation consent and dispatch. Verify revocation and duplicate prevention. Test external delegation separately from filing. |
| Firm knowledge and distribution | **Library → Knowledge**, **LexHub → Installed** · 6D, CN03 P1 and CN06 P2 for Packs | Require an owner, sanitized content, a version and a tested audience. Private agent versions confer no firm distribution rights. |
| Schedules and events | **Workflows** · 6E, AG06 P1 and AG12 P2 | [Filevine LOIS Routines](https://www.filevine.com/lois/) links triggers to repeatable steps. Recheck permissions on each invocation and handle duplicate events, missed runs and closed Matters. |
| Free-form visual graph and public exchange | After pilot · AG14 and CN08 P2 | Keep both out of the guided 6B editor. On December 29, 2026 the product owner chose [Sim](https://github.com/simstudioai/sim) as the source for the visual graph. Use its Apache 2.0 code and leave out the `ee` folders, which have a separate licence. Scope and timing are not yet agreed. The [LexHub design](../05-design/NorthWrit-LexHub.md) defines the scope of approved discovery. |

**Reference policy.** The external code links point to the exact revisions reviewed. They illustrate individual patterns. NorthWrit retains its own authorization, persistence, UI and run history. Source adaptation remains confined to the separate design trial. Review the [LobeHub Community License](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/LICENSE), [Dify license](https://github.com/langgenius/dify/blob/476ced03e7ca35d0ba4d40beaf732e161941d066/LICENSE) and [OpenAI Agents SDK license](https://github.com/openai/openai-agents-js/blob/f0012518a026788c21598f6ca62fb8d8f7a7755f/LICENSE) before considering any source reuse.
