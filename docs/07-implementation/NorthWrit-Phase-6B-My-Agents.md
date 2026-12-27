# My Agents · Phase 6B

## Requirements

A Matter editor needs to choose the right starter, leave a long-running review, and return to the decision without searching every draft revision. The [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) identifies Contract Review and Research Memo as the two AG04 demonstrations. AG02 and AG03 require one private run identity and explicit decisions.

On December 21, 2026 we checked [Harvey Agents](https://www.harvey.ai/platform/agents) for legal workflow selection and [Legora Skills](https://legora.com/product/skills) for reusable firm procedures. Clio and Filevine returned HTTP 403. Adopt task-specific starters that disclose inputs, processing and the exact result before starting work. Keep the [notice review](NorthWrit-Phase-6A-Contract-Review.md) and [Ontario memo](NorthWrit-Phase-6B-Memo-Workspace.md) execution paths.

## Design and architecture

- Matter → Agents opens Runs. My Agents offers the permitted starters. Skills describes the fixed procedures they use. Approvals lists the signed-in editor’s pending decisions. Opening a link never starts a job or approves an output.
- Contract Review requires Matter editing access, two saved sources and a playbook rule the reviewer owns. Research Memo additionally requires the configured historical collection and named reviewer. Neither starter accepts arbitrary tools or credentials.
- Query both private histories on the server. Only return navigation identifiers, state, revision and timing. Bind reads to the actor, organization and Matter. Recheck inputs, evidence, role and deadline through the existing operation when opening or deciding. Keep private text out of the index.
- Verify real uploads, the two-day excess over a 45-day ceiling, an independent memo generation, reopening after reload, and denial across Matters and accounts. Verify zero additional runs from navigation and one shared result after a decision.

The directory uses existing workspace pagination and role checks. Selecting a Matter opens its existing Agents page. The directory fetches no report content. A separate request supplies the signed-in editor’s activity.

## Intelligent Workspace · December 27, 2026

**Requirement and research.** An editor should be able to start from a task or resume a private review without guessing which Matter owns the evidence. The [LexHub research notes](../05-design/NorthWrit-LexHub.md) record the product references. We used Harvey’s visible review steps, Legora’s context and skill shortcuts, Clio’s Matter selector and Filevine’s passage inspection as design inputs.

**Design.** [Agents → Overview](../guides/user-guide.md#open-agents) pairs a single composer with the three most recent runs. Keep the complete Matter directory available below it, including when the activity request fails. Keep navigation to My Agents, Agent Builder, Teams, Runs, Approvals and Resources visible. Use the [shared workspace surfaces](../engineering/design-system.md#floating-workspace-surfaces) on Assistant and Agents.

**Implementation and scope.** [AgentOverview](../../apps/web/src/app/components/agents/AgentOverview.tsx) matches text locally to the existing procedures. The single **Compare notice periods** shortcut preserves existing instructions. Automatic matching requires a supported request. A request to contact a supplier requires an explicit choice to continue with comparison only. The Ontario starter requires the eligible Matter. Choosing a saved review links to that review’s setup. Only identifiers travel in the link. Switching account or workspace discards unsent text and context. Private execution, evidence validation and approval remain with the existing Matter services. General task planning, document search by mention and user-authored skills remain outside this change.

**Review and verification.** For AG02–05 and AS05, check that the selected Matter is editable, a source opens only its own setup, unsupported requests have a recovery path and reviewing a proposal creates no jobs. Verify keyboard access, narrow widths, reduced motion and both themes. The [connected scenario](../../tests/browser/e2e/matter-library-acceptance.spec.ts) covers sign-in, task selection, catalog installation, testing, private execution, evidence and human decisions. This flow uses a rule-based comparison and requires no model call.

**Results.** On December 27, 2026 the production build and connected Linux Chromium scenario passed with synthetic accounts and two indexed contracts. The run covered installation, a versioned preset, private execution, evidence inspection, approval navigation, stopping a run and removal. The isolated parser crashed on this host with Node 24.22.1. Node 22.23.4 completed the same check with the resource limits intact.

The final sidebar accessibility and spacing changes were checked separately. All 127 targeted tests, web and browser type checks and scoped web lint passed. Isolated Chromium renders with synthetic state showed no page overflow at 320, 390, 1024 or 1440 pixels. Automated accessibility scans found no violations in those overview states, including dark mode at 1440 pixels. Windows and live inference were outside this check.

### Keyboard access and draft retention · AG02

A reviewer should be able to add a skill or reuse a saved review without retyping a task or sending it to a service. [Legora Skills](https://legora.com/product/skills) informed the two shortcuts. The [W3C keyboard guidance](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) informed Down Arrow and Escape. NorthWrit keeps native multiline editing, a search field and buttons. Only an unmodified Down Arrow at the end of the task enters the open picker.

The task, selected skill and review identifier stay in memory. Recheck skill availability for the chosen Matter. A saved review always opens its own Contract Review setup. Removing a selection closes its previous proposal. No new API, storage or model call is needed.

On December 27, 17 Agents page tests passed, including draft retention, saved-review removal and focus restoration. Isolated Chromium checks at 390 and 1440 pixels used synthetic state to exercise selection, dismissal and the intake link. Automated accessibility scans reported no violations in the tested picker and proposal states. The production run used pointer selection. The connected Linux Chromium rerun on the development build passed with Down Arrow, Enter and focus restoration, followed by LexHub installation, private execution, evidence inspection and stopping the run.

### From discovery to a private review · December 27, 2026

**Requirement.** A reviewer should be able to find a saved preset, reopen the right run in one action and see whether a change has been tested. The catalog must keep private activity and preset names out of its results. This covers AG02, AG04 and the existing notice procedure in AG05 and AG09.

**Design research.** We checked [Legora Skills](https://legora.com/product/skills) for task-based discovery, [Filevine LOIS](https://www.filevine.com/lois/legal-research/) for passage-level review, [Clio](https://www.clio.com/features/legal-ai-software/) for working in Matter context and [Harvey Agents](https://www.harvey.ai/platform/agents) for reusable instructions and playbooks. The [catalog](../05-design/NorthWrit-LexHub.md) pairs the notice skill with inspectable sample clauses. My Agents shows the reviewer’s own work. The [builder](NorthWrit-Phase-6B-Agent-Builder.md) groups private settings and checks beside the sample test and version history. Small screens follow the same four steps in order.

**Architecture and limits.** The three views share a heading and workspace colors. The [catalog component](../../apps/web/src/app/components/agents/StarterCatalog.tsx) matches the first run of the relevant kind in the existing ten-entry activity list. A memo must also match the designated pilot Matter. The link reuses the existing private run route and requires access at the destination. If the list contains no match, the starter remains usable without a recent-run link. My Agents searches the draft name when present, otherwise the newest version. LexHub searches starter metadata only. Clearing a search returns keyboard focus to the field. Filtering cancels any pending removal confirmation. There are no additional requests, model calls or permission grants.

**Verification.** On December 27, 45 focused tests passed, along with web and browser type checks and scoped web lint. Chromium renders of My Agents, Agent Builder and LexHub used synthetic state at 320, 390, 1050 and 1440 pixels, with dark mode at 1050. The scans reported no horizontal page overflow or automated WCAG 2.0/2.1 A or AA violations in those states. These checks cover the rendered screens only.

The [connected Chromium scenario](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed on Linux with Node 22 and the development web server. It installed Contract Review, restored a private draft after reload, tested the rule, saved a version, copied it to a Matter, ran privately and inspected evidence. After stopping the review it found the preset by name in My Agents, checked the exact run URL, reopened the stopped review and removed the installation. The scenario used synthetic documents and the real API and worker. It did not exercise live inference, a production build or Windows.

### Teams, Runs, Approvals and Resources · December 27, 2026

**Requirement.** A reviewer needs to understand the procedure before choosing a Matter, see who checks the draft and find time-sensitive decisions even when newer runs fill the recent list.

**Design.** [Legora Skills](https://legora.com/product/skills) informed the searchable procedures and [Filevine LOIS](https://www.filevine.com/lois/legal-research/) the example with source passages. [Harvey Agents](https://www.harvey.ai/platform/agents) informed the visible review sequence and [Clio](https://www.clio.com/features/legal-ai-software/) the focus on work needing attention by Matter. NorthWrit keeps the choice to share inside the Matter.

**Scope.** Prioritize resuming and reviewing existing work (P0, AG02–AG03). The [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) also calls for skills (AS05) and team handoffs (AG10). This change covers the existing skills and Contract Review roles only. It adds no new execution authority, model calls, integrations or storage.

**Implementation and limits.**

- [Teams](../../apps/web/src/app/components/agents/NoticeTeam.tsx) previews the selected specialists and attempt limit. It passes the same choices to the existing Contract Review intake. Changing the preview starts no work.
- [Runs and Approvals](../../apps/web/src/app/components/agents/ActivityWorkspace.tsx) search the authorized response locally. Runs filters the ten most recent rows. Approvals uses the separate ten earliest deadlines and the full pending count. Refresh removes stale rows and preserves the filter. Changing section, account or workspace resets the search. The Matter rechecks access when a reviewer follows a link.
- [Resources](../../apps/web/src/app/components/agents/StarterCatalog.tsx) searches eligible starter metadata. It never indexes private presets or Matter text. The Ontario procedure requires the existing pilot grant. [The guide](../guides/user-guide.md#inspect-a-skill) walks through the sample and review steps.

**Review and verification.** On narrow screens the active link could disappear after the font or approval count loaded. The navigation now observes link sizes as well as the bar. A Chromium rendering of the four views with synthetic records passed checks at 320, 390, 1050 (dark) and 1440 pixels. The active links stayed visible, the panels fit and axe reported no WCAG 2.0/2.1 A or AA violations in the tested main regions. These automated checks do not establish full accessibility conformance. All 50 focused web tests passed in a serial run, including failed refresh, workspace changes and pilot eligibility. Web and browser type checks and scoped web lint passed.

The [connected Chromium test](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed against the isolated API, database and worker on Linux with Next.js in development mode. It searched Resources, checked the Teams intake link, installed a starter, configured a preset and verified that Runs and Approvals led to the same private review. Stopping the run removed the pending decision. The browser used a snapshot taken before the final mobile navigation, spacing and Teams subtitle edits. The separate layout and component checks covered those edits. This pass did not exercise Windows, a production build or live model inference.

## Workspace installation and reuse · December 22, 2026

**Requirement.** An editor who applies the same notice threshold to multiple clients needs to reuse the rule without carrying one Matter’s sources into another. The outcome is one personal installation after duplicate requests, a versioned preset and a separate, untested draft for each selected review. On December 22 we revisited [Harvey Agents](https://www.harvey.ai/platform/agents) and [Legora Skills](https://legora.com/product/skills). Task-led discovery and repeatable procedures inform the design. Clio and Filevine returned HTTP 403. The implementation uses NorthWrit components and permissions.

**Design.** [LexHub](../05-design/NorthWrit-LexHub.md) offers Discover and Installed. The same [starter descriptions](../../apps/web/src/app/components/agents/starters.ts) appear inside a Matter and in the catalog. Installation pins a personal shortcut. Starting from a Matter remains possible without installation. The [user guide](../guides/user-guide.md#install-and-reuse-a-starter) covers the full journey.

| Scope | Delivered behavior | Boundary |
| --- | --- | --- |
| AG02–04 · Overview, My Agents, Runs and Approvals | Search Matters, return to the ten latest runs or the next ten decisions by deadline. Count all pending decisions. | Current actor and workspace only. Use the Matter for older history. |
| AG05 · Agent Builder | Test sample periods of 1–999 days against a minimum excess of 0–999. Save one personal preset, inspect the latest 20 revisions and restore an earlier version as a new revision. | A synthetic result cannot enable a run. Copy the [tested workflow](NorthWrit-Phase-6B-Agent-Builder.md), private instructions, name and threshold to an eligible original review. The picker lists up to 25 private and 25 saved reviews. Each private draft needs a fresh Matter test. |
| Skills and Teams | Resources explains the fixed procedures. [Teams](NorthWrit-Phase-6B-Review-Teams.md) keeps the evidence and contract checks fixed. Choose a drafting specialist, review specialist and attempt limit before opening the Matter. | The worker checks the report and citations against the selected excerpts and ceiling. The reviewer decides whether to share the result. Arbitrary team composition, independent legal critique and skill authoring remain open. |

**Architecture and recovery.** The [API](../../apps/api/src/modules/agent-library/agentLibrary.service.ts) limits commands and resolves pilot eligibility. The [database function](../../apps/api/migrations/20261222_01_agent_library.sql) checks membership, filters exact run definitions and rechecks Matter access. Separate personal, organization and user scopes prevent cross-workspace reuse. One installation row serializes edits. A stale revision requires refresh. A copy references the original preset and uses the existing private setup operation at revision zero to prevent overwrites. Removal hides the preset until reinstallation and leaves previous copies independent. No document, account grant, model or job travels with an installation.

The registry currently supports two pinned official starters. It does not support firm publishing, administrator assignments or installing arbitrary code. Connector and plugin discovery remains in 6C. The existing Settings → Connectors page continues to manage accounts.

## Return to a review from Assistant or Workflows

**AG02–AG03 · December 23, 2026.** A reviewer should be able to reopen the same private run from Assistant, Workflows, Agents or its Matter. One stop decision must remove it from every approval list. The review must stay private while the lawyer compares the agreement, amendment and rule.

[Clio](https://www.clio.com/features/legal-ai-software/) emphasizes bringing Matter context into everyday work. [Harvey](https://www.harvey.ai/platform/agents), [Filevine](https://www.filevine.com/) and [Legora](https://legora.com/product/workflows) describe legal workflow automation. NorthWrit keeps a single place for the actual decision so returning from another screen cannot start a second job or create a competing approval.

The [activity dialog](../../apps/web/src/app/components/agents/AgentActivity.tsx) uses the same run links and list as Agents. The Assistant start screen and Workflows list request private activity only when the reviewer opens the dialog. A change of account or workspace closes it. The [shared loader](../../apps/web/src/app/components/agents/useAgentLibrary.ts) aborts superseded reads, clears stale rows before retry and refreshes active lists on reconnect or tab return. Agent Builder keeps unsaved edits during those events.

Only the selected Matter review loads the report. [Contract Review](../../apps/web/src/app/components/projects/NoticeRuns.tsx) shows the pinned excerpts and rule when the review is current and awaiting a decision. An inline disclosure keeps keyboard focus in the review. Sharing and stopping use the existing server-side decision checks. This change adds no model calls, tool access or new approval authority.

## Reviewer walkthrough

1. Open **Agents** after Workflows on Home. Search for a Matter and select **My Agents**, or use **Matter → Agents → My Agents**. Select **Start Contract Review**. In Drafts, choose a saved draft with two indexed versions. Select your playbook, a notice rule and the two full sentences. Preview the calculation and confirm the governing amendment before delegating.
2. Use **Open review in Agents** or reopen it through **Runs**. Check the exact versions, the operative term, the proposed wording and any missing evidence. Save the report to the Matter only when ready. This produces a draft that still needs Folio review.
3. For the configured pilot reviewer, **Start Research Memo** opens the five-source Ontario exercise. Inspect the sources, draft and six decisions in the [memo walkthrough](NorthWrit-Phase-6B-Memo-Workspace.md#reviewer-walkthrough).
4. Use **Approvals** to reach pending source checks, CiteCheck, revisions, final memo approval or report sharing. Expired items stay in Runs for recovery. An entry in the list confers no authority. The workflow rechecks scope on open and again on a decision. Skills shows the fixed input requirements and processing method of each available starter.

The [run index](../../apps/api/migrations/20261221_04_matter_agent_runs.sql) returns 25 starts per page, newest first. A cursor must belong to the same actor and Matter under an accessible workflow. The index never returns report text, excerpts, prompts or approval checkpoints. Only explicit authenticated operations mutate the underlying workflow.

## Build a private agent

A Matter editor can reuse a completed Contract Review or [copy settings to a private review](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#copying-into-a-matter) without retyping notice clauses. The [setup and launch records](../../apps/api/migrations/20261221_05_private_notice_agents.sql) point to that editor’s original review.

1. Open **Build Agent**. Choose a saved review or an existing private setup, inspect its sources and give the setup a display name. The setup picker shows up to 50 original reviews, prioritizing saved setups.
2. Set the minimum number of days above the playbook ceiling. Use 0 for an unconditional comparison. With a 47-day amendment and a 45-day rule, 3 fails and 2 passes. Save the draft and test it. Inspect the evidence and the result. The comparison uses no model tokens.
3. Enable the tested revision for yourself. Reopen it from **My Agents** and select **Run privately**. A job prepares a new private report. Review it before saving to the Matter. Disabling or editing invalidates activation. Existing runs retain their independent decision and expiry checks.

The server checks actor, Matter, organization and revision. Test, enable and run revalidate the source versions and rule. The client cannot select another model, write destination or tool. [Agent Builder](NorthWrit-Phase-6B-Agent-Builder.md) adds private instructions for the reviewer and an optional notice period change calculation. General step editing, executable prompts and shared publishing remain open.

## Verification

Use the [isolated setup](NorthWrit-Phase-6B-Live-Research-Memo.md#reproduce-the-connected-checks) and the [combined fixture](../../apps/api/scripts/verify-matter-agents.cjs). The [browser test](../../tests/browser/e2e/matter-memo-acceptance.spec.ts) exercises both workflows on synthetic data.

```sh
npm run build --workspace apps/api
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --agent-builder --evidence /tmp/private-builder.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --agent-library-browser --schema-baseline 93dff9f --evidence /tmp/agent-library.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --agent-library-browser --production-web --evidence /tmp/agent-library-production.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --evidence /tmp/my-agents.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --memo-browser --schema-baseline bdb76d5 --evidence /tmp/my-agents-browser.json
```

### Agent activity verification on December 23, 2026

The [connected Chromium check](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed on a fresh isolated database with the development web server. The synthetic reviewer reopened one private run from Matter Approvals, Assistant, Workflows and Agents. Taking Chromium offline during a Workflows refresh removed the stale link. Reconnecting restored it automatically. At 390 pixels the reviewer opened the clauses and rule by keyboard and retained focus after closing them. Stopping the run cleared all four approval lists. Assistant and Workflows retained the cancelled run in history. The reviewer then removed the starter.

The initial browser checks exposed a race between identical triggers on consecutive pages and a route assertion that timed out before navigation finished. The test now waits for the destination route and active navigation item. The web suites passed 180 distinct tests including the additional tab-return check. The 12 dependency checks, scoped lint and web and browser type checks passed. Tests cover a single reviewer and synthetic contract terms on Linux Chromium. Multi-reviewer routing, live memo inference, Windows and production acceptance were outside this check.

### Workspace verification on December 22, 2026

- The [connected library test](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed on Linux Chromium with the schema upgraded from `93dff9f`. The same workflow passed against a separate local production build on a fresh database. A synthetic reviewer navigated to LexHub by keyboard, searched, installed Contract Review, tested both sides of the threshold, saved and reloaded a preset, copied it at a 390-pixel viewport, tested and enabled the Matter draft, ran it privately, returned through Approvals, stopped the run and removed the starter.
- A separate clean database run used real authentication, isolated organizations, DOCX indexing and a queue worker. Duplicate installs converged. Cross-organization access, unapproved pilot installation, stale edits and duplicate copies failed. Restoring an earlier preset created a new revision. A copied draft required a fresh test before activation.
- The focused suites passed 88 web tests and 86 API tests, including the migration ledger and dependency checks. Four worker cases deliberately changed the calculation, wording, amendment or rule. Each stopped before a report could be checkpointed. The review found and fixed a circular type import and aligned sample periods with the 1–999 day parser. The migration ledger exceeded its time limit during concurrent builds and passed on rerun with its original limit.
- API and web production builds, affected TypeScript checks and scoped web lint passed. The default web build reported a CSS optimizer warning on the existing `::highlight(response-excerpt)` selector. The isolated Webpack build warned about top-level await in the DOCX editor dependency. The test covered the approval journey in Chromium, leaving editor compatibility on other browsers unverified.
- These exercises used synthetic data and deterministic processing. They provide no new inference, Windows, independent legal review or deployment evidence.

### Local results on December 21, 2026

The upgraded database from `bdb76d5` passed all ten connected checks. Chromium followed the new Home entry into the selected Matter, inspected Skills, reopened the report through Approvals, rejected a three-day threshold, accepted two days and stopped a new private run. The Ontario pilot generated a draft with local Qwen2.5 3B, recorded CiteCheck decisions, exported the approved DOCX and reopened an edited Folio copy with the original citations. The separate builder fixture passed three checks including request replay and withdrawn evidence. All data was synthetic apart from public statutory material.

The focused suites passed 110 web tests and 107 API tests. These results cover a local development web server on Linux. Windows, production deployment and independent legal review were outside this run.

The local model is used solely by the memo exercise. The Contract Review comparison and report assembly are deterministic. This implementation covers the two selected AG04 starters. It does not close the full Phase 6B catalog, independent legal review, multi-reviewer inbox or Windows acceptance.
