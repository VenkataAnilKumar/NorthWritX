# Agents and LexHub workspace plan

**Approved direction · Phase 6B · 28 December 2026**

Reviewed NorthWrit `5305b18` and LobeHub `326ed0c8`. Implementation notes below distinguish local evaluation from rollout.

## Start with a review a lawyer needs to finish

**First delivery.** Give a lawyer returning to a supplier agreement one place to find a pending review, inspect the exact evidence and resume the decision. Keep the existing six Home destinations. Limit the first change to the inside of Agents. Refresh LexHub separately after the review workflow passes.

### The first five actions

1. **Open Agents → Agent Inbox.** If a decision is due, show the Matter, review type and deadline. With no work yet, offer the available starter and a Matter picker. Never open a private report merely because the page loaded.
2. **Select a review.** Keep the task list in a collapsible sidebar and open the selected run in the centre. Show whether the result is private and which revision it concerns.
3. **Check a finding.** Select the reported two-day excess to inspect the 47-day amendment and 45-day playbook ceiling. Show the original 30-day term separately. The increase is 17 days. Both calculations need their own sources.
4. **Inspect the passage.** Open the relevant excerpt in a resizable side panel. On narrow screens use a full-width view. Closing it returns focus to the same finding.
5. **Resume the decision.** Open the existing Matter review for that exact run. The lawyer can share or stop there. Refresh status on return. A source change or expired review must prevent a stale decision.

### What stays where

**Agents** opens **Agent Inbox**. The proposed sidebar includes **My Agents**, **Agent Builder**, **Legal Teams**, **Tasks & Runs**, **Conversations** and **Approvals**. Recent Matters and Recent Activity are shortcuts to authorized records. Approvals filters the same pending decisions shown in Agent Inbox. Count each decision once. Keep legacy Overview, Teams, Runs and Resources links working, including their selected Matter and run.

**Agent Inbox** groups Pending approvals, Needs attention, In progress, Completed and Notifications. Notifications link to the underlying task. Stopped runs remain in history and never count as completed.

**LexHub** has six target sections in order — **Agents**, **Legal Skills**, **Apps**, **MCP Servers**, **Connected Apps** and **Installed**. See the [catalog responsibilities and migration](../05-design/NorthWrit-LexHub.md#target-catalog). The current Discover and Installed views remain available during the transition. Private presets and run history stay in Agents.

**Protected surfaces** include Assistant, Matters, Library, Workflows, Settings, Administration, authentication, the global sidebar, Word and the Windows shell. Preserve their routes, contracts, permissions, styling and behaviour. Any required change outside Agents or LexHub needs a separate impact review and explicit approval first.

### From the sidebar to a private preset

1. The arrow beside Agents opens My Agents. The ellipsis manages shortcut visibility and, when supported, categories and list length. Hiding an agent preserves its installation, private versions and history.
2. The plus menu offers **Create agent**, **Create legal team**, **Add from My Agents** and **Add from LexHub** as each action becomes available. Pinning an installed agent must never reinstall it. Catalog selection must respect pilot eligibility.
3. Create agent asks for a name and eligible starter. In 6B, begin with an installed Contract Review preset. Open the private editor and keep selection of Matter evidence separate. Preserve the [current test and save requirements](NorthWrit-Phase-6B-Agent-Builder.md). The Research Memo pilot remains outside Builder.
4. Show editable Instructions alongside the builder panel. Knowledge explains required sources and Access explains who may use the preset. Review any suggested change before applying it. Retain manual editing when a provider is unavailable. On narrow screens, return from the panel to the same field without losing changes.
5. Reopen the saved version in My Agents. Test a copy against the selected Matter before use. For Legal Teams, start with the existing bounded drafter and reviewer. Show who checks the result and when work stops. Arbitrary membership and autonomous delegation remain future decisions.

### Existing product boundaries

| Owner | Workspace interaction | Regression check |
| --- | --- | --- |
| Assistant and Workflows | Keep existing conversations, workflow definitions and entry points. Reuse the approved execution path. | Reopen a thread and a Contract Intelligence review with the workspace switch both on and off. |
| Matters and Library | Reference authorized documents and pinned revisions. Return to the exact review for a decision. | Revoke access or change the source between inspection and approval. Block the stale action. |
| Settings and Administration | Keep identity, AI Providers, private accounts, role policy and audit in their existing services. | A pin, installation or team assignment grants no new authority. Verify denial across workspaces. |

Use NorthWrit’s backend, PostgreSQL records, file storage and worker. Reuse selected presentation components through NorthWrit data adapters. Keep one identity, one run history and one approval record across entry points.

## Core feature decisions

These decisions describe placement and scope. “Later” indicates a dependency or a separate product decision. Only working capabilities should appear in navigation.

| LobeHub feature | NorthWrit destination | Decision |
| --- | --- | --- |
| Home | Agent Inbox | Resume work through Agent Inbox. Keep the global Home intact. |
| Chat | Agent Chat | Later, within a selected agent and Matter. Preserve Assistant and its existing threads. |
| Agents | My Agents | Show personal installations and private configuration. Distinguish recent activity from runs proven to use a preset. |
| Agent Builder | Agent Builder | Keep manual controls and optional descriptions. Preserve draft recovery, testing and private versions. |
| Agent Groups | Legal Teams | Start with bounded drafting and review roles. Display the handoff and attempt limit. |
| Topics | Conversations | Later, after thread ownership, history, retention and deletion are defined. A run is distinct from a conversation. |
| Tasks | Tasks & Runs | First delivery. Group pending decisions and recent activity, with a route to full history by Matter. |
| Marketplace | LexHub | Keep one catalog. Show publisher, version, inputs, processing method and installation scope. |
| Skills | Legal Skills | Inspect supported procedures in Resources. Separate installing a starter from granting tool access. |
| Knowledge Base | Library | Refer to authorized Library versions in the selected Matter. Keep source ownership in Library. |
| Artifacts | Work Products | Inspect the existing revision alongside evidence. Keep sharing, approval and export separate. |
| Pages | Legal Drafts | Open the existing draft editor. Consider inline editing only after conflict and revision rules are proven. |
| Plugins | App actions | Phase 6C. Require an approved capability, assignment and operation scope. |
| Apps | Apps | Phase 6C. Inspect a service, its tools, permissions and data destinations before setup. |
| Connected Apps | Connected Apps | Phase 6C. Show the current user’s connection status and link to Settings → Connectors. |
| MCP Servers | MCP Servers | Phase 6C. Describe each approved server once and authorize tools individually. |
| Installed resources | Installed | Track personal versions independently of account connection state. |
| Orchestrator | Master Agent | Coordinate only approved roles within the attempt limit. Human review remains mandatory for disclosure. |
| Statistics | Usage & Audit | Show measured run activity only to authorized viewers. Retain existing audit controls. |
| Model Settings | AI Providers | Use permitted configured routes only for supported model steps. Keep rule-based reviews model-free. |
| Permissions | NorthWrit access controls | Keep authorization in NorthWrit services. Recheck at read, execution and decision time. |

## Nine additional capabilities

These are recommendations for sequencing. They do not expand the approved pilot or create nine new tabs. The [Phase 6 register](NorthWrit-Phase-6-Implementation-Plan.md#scope-and-acceptance-register) remains authoritative.

| Capability | Placement and timing | Proof required |
| --- | --- | --- |
| Agent Inbox | 6B, AG02–03. Order pending approvals by deadline. Count only open decisions. | A run present in two lists appears once in the combined list. An expired decision drops out. A decision made elsewhere refreshes here. |
| Agent Memory | After the first review. Extend the [limited Matter memory pilot](NorthWrit-Phase-6A-Agent-Memory.md) only with approval. | Start with nothing selected. Show the source revision. Deselect, revoke access or switch Matters and verify the fact is absent from subsequent requests. |
| Agent Automations | 6E, AG06–08. Selected schedules and triggers use the workflow service. | Test duplicate triggers, missed runs, time zones, closed Matters and revoked permissions. Require a fresh decision for disclosure. |
| Agent Evaluation | 6B, AG05. Start with test results inside Builder. | A missing source, unsupported claim or stale passing test blocks release. Record expected findings and reviewer disposition. |
| Agent Usage | 6B run details where measured. | Distinguish zero model calls from missing usage. Show elapsed time, tokens and cost only with sufficient records. Reconcile retries. |
| Agent Versioning | 6B, AG09. Preserve private versions and extend lifecycle controls separately. | A two-tab conflict preserves local edits. Restore creates a revision. In-flight runs retain their pinned version. Cloning transfers no authority. |
| Multi-agent collaboration | 6B, AG10 and AS05. Constrain the drafting and review team. | Seed a false claim. The reviewer flags it or stops at the attempt limit. Verify only the selected evidence reaches each role. |
| Interactive Artifacts | 6B first delivery, AG02–03. Read-only findings and excerpts. | Open the correct pinned passage in one action. Changing the source blocks stale sharing. Closing the panel restores focus. |
| Agent Analytics | Later, following an explicit metrics and audience decision. | Reconcile outcomes and latency against run records. Exclude private text and inaccessible Matters. Keep firm reporting out of this change. |

**Priorities.** Protect run history and checkpoints first (AG02 and AG03, P0). Preserve specialist setup, starters and Builder (AS05, AG04 and AG05, P1). Versioning and team handoffs remain bounded 6B demonstrations (AG09 and AG10, P2).

**Later boundaries.** Phase 6C covers external tools and delegation. Phase 6D covers approved firm knowledge collections and Packs. Phase 6E covers scheduled execution. Public publishing, arbitrary autonomous teams and a second administration system are outside this proposal.

## Source audit and reuse strategy

### What the code review changed

Both [Agents](../../apps/web/src/app/%28pages%29/agents/page.tsx) and [LexHub](../../apps/web/src/app/%28pages%29/lexhub/page.tsx) render [AgentHome](../../apps/web/src/app/components/agents/AgentHome.tsx). [AgentActivity](../../apps/web/src/app/components/agents/AgentActivity.tsx) is also used by Assistant and Workflows. Keep that shared entry point stable. Mount the new view only in the selected route and scope its styles locally.

| Pinned upstream source | Review finding and proposed treatment |
| --- | --- |
| [Task sidebar](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentSidebar/Task) | The hook uses a task store and hides finished columns. Evaluate the grouping and keyboard behaviour with NorthWrit rows. Keep completed and stopped work reachable. |
| [Right panel](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/RightPanel/index.tsx) | Evaluate resizing and mobile drawers. Keep panel state local and discard private content on scope change. |
| [Chat drafts](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/ChatInput/draftStorage.ts) and [Builder](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentBuilder/index.tsx) | Chat persists text in browser storage. Builder uses global and agent stores. Exclude those mechanisms. Preserve NorthWrit’s in-tab recovery and server-owned tests. |
| [Inbox](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentInbox/index.tsx) | Upstream includes invite and key management. Use NorthWrit’s Agent Inbox. No inbound credentials or remote invitations are needed. |
| [Catalog tabs](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/Marketplace/CatalogViewTabs.tsx) | Separate discovery from installed resources. Retain NorthWrit routing, eligibility and installation records. |

The isolated NorthWrit preview reused task grouping, panel behavior and directory utilities. It retained the 28-file AgentViewAll module separately for comparison. Its in-memory drafts, team selection and checklist demonstrate interactions only. No application integration or live inference was verified by that preview. Before importing code, record the file and revision, license clearance, notices, modifications, dependencies, bundle impact and maintenance owner. The product owner handles licensing. Review compatibility with [NorthWrit’s terms](../../NOTICE.md) and the [upstream terms](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/LICENSE). Use NorthWrit branding and retain required attribution.

### What the local study established

The self-hosted LobeHub study captured 85 desktop screens and states with synthetic data. The operator created an agent, reopened saved instructions and added it to a blank group. [Creation actions](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/HomeSidebar/hooks/useCreateMenuItems.tsx) separate creating, selecting and discovering agents. [Profile composition](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/routes/%28main%29/agent/profile/index.tsx) places Builder beside the editor. [Marketplace routing](https://github.com/lobehub/lobehub/blob/326ed0c86e57784419516e01acfe9a60325da962/src/features/Marketplace/paths.ts) distinguishes Apps from Connected Apps.

Public search worked while the combined feed, a group detail and credential loading failed. Preserve filters on retry and distinguish unavailable data from a successful empty search. Paid hosting, external devices and live model runs were unverified. The pinned sources guide design. They do not establish NorthWrit acceptance.

### Product research

Primary sources reviewed 28 December 2026. [LobeHub tasks](https://lobehub.com/docs/usage/getting-started/task) distinguish pending review from completion. [Harvey](https://www.harvey.ai/platform/agents) and [Clio](https://www.clio.com/features/legal-ai-software/) inform explicit review points. [Legora](https://legora.com/product/skills) and [Filevine](https://www.filevine.com/lois/) inform reusable methods. NorthWrit’s first test is whether a lawyer can verify a finding before sharing it.

## Delivery sequence and architecture

Each increment follows [Requirements → Design → Architect → Code → Test → Review](../guides/developer.md#required-delivery-process-for-every-phase). These are delivery steps inside Phase 6B. The [Builder order](NorthWrit-Phase-6-Implementation-Plan.md#advanced-agent-builder-delivery-order) and wider Phase 6 acceptance requirements still apply.

| Step and owner | Deliverable | Exit condition |
| --- | --- | --- |
| 1. Product and design | Show the current workflow beside a clearly labelled interactive proposal. Include pending work, no work, evidence, denied access and a mobile return path. | The product owner reviews the design before app code changes. Record the current task time, clicks and errors for comparison. |
| 2. Web and security | Add an opt-in, read-only Agent Inbox under Agents. Use existing identity and library reads. | Verify two accounts, two workspaces, empty results, duplicate rows, deadlines, search and reconnect. Opening Agent Inbox sends no write or model request. |
| 3. Web and legal | Add the finding and passage panel for pending Contract Reviews. Hand the decision to the existing Matter view. | Complete the five actions with a signed-in test account. Check both arithmetic results and the precise excerpt revision. Deny a withdrawn source. |
| 4. Agent engineering | Deliver the sidebar, My Agents and private Builder first. Follow with Legal Teams and links to Resources. Keep the [draft recovery flow](NorthWrit-Phase-6B-Agent-Builder.md#private-draft-recovery). | Reopen, edit, test, version and copy a preset. Require a separate Matter test. Exercise a conflicting save and a lost response. |
| 5. Catalog engineering | Refresh LexHub independently with Agents, Legal Skills and Installed where functional. Keep Apps, MCP Servers and Connected Apps gated on 6C. Preserve Contract Review and the restricted Research Memo pilot. | Install twice with one result, remove and reinstall. Existing Matter copies survive. A user outside the pilot cannot discover or start the memo. |
| 6. Product and operations | Run regression checks, compare the old and new experiences and rehearse rollback. | Release only the accepted views. Record unresolved issues, owners and evidence. Keep unsupported options hidden. |

### Agent Inbox implementation · AG02 and AG03

The [read-only inbox](../../apps/web/src/app/components/agents/AgentInbox.tsx) is an opt-in web increment. Set `NEXT_PUBLIC_AGENT_INBOX=1` before building to land on Agent Inbox at `/agents` or open `/agents?view=inbox`. Unset the flag or set it to `0` and rebuild to restore the original landing view. The public build flag controls navigation only. Existing permissions and server decisions still apply. Keep explicit Overview and Contract Review intake links available in both builds.

Use the existing wave header, search field, run rows and Approvals count. The inbox combines two bounded lists returned by the same authorized read. Pending entries take precedence by run ID. Stopped and closed reviews remain in History. Search and filters are local to this view. New task and full history open Overview. Each result opens its existing Matter run. This increment does not add an assignment feed, new notifications, an inline decision or agent creation.

Run the [connected library journey](../../tests/browser/e2e/matter-library-acceptance.spec.ts) from the repository root with disposable infrastructure and synthetic data. Omit the flag for the default journey.

```sh
NEXT_PUBLIC_AGENT_INBOX=1 node apps/api/scripts/verify-source-journey.cjs --agent-library-browser --production-web --evidence /tmp/northwrit-inbox.json
```

Verification for AG02 and AG03 passed in an isolated production build with synthetic Matters on Linux Chromium. The inbox opened the same private review as Runs and Approvals. The browser test exercised Enter and Back at 1440 pixels and checked for horizontal overflow at 320, 390 and 1440 pixels. The 65 passing targeted web tests included [inbox cases](../../apps/web/src/app/%28pages%29/agents/page.test.tsx) for account changes, expired decisions and recovery after a failed request. Windows, live model execution and pilot sign-off remain outside this verification.

### Phase 6B.2 · Inspect a pending Contract Review

[Harvey’s agent workflow](https://www.harvey.ai/platform/agents) links claims to source material. For a lawyer reviewing a notice change, the measurable goal is one action from the finding to both pinned clauses and the rule. Keep the inbox list in place. Expand one finding below its row and use a side dialog for the evidence, full width on phones. The local 6B.3 evaluation replaces inline expansion with the separate review view.

[View finding](../../apps/web/src/app/components/agents/InboxFinding.tsx) reads the selected private run on demand. It labels the run revision, derives the signed change from the two terms and uses the server's excess over the ceiling. Inspect passages repeats the authorized read before displaying quotes. The panel reuses the Matter evidence component. A failed read, stale scope or expired decision hides the evidence. Visibility changes and activity refreshes recheck the list. An already visible panel can reflect the previous read until refresh or expiry. The Matter remains responsible for the final decision and its authorization.

Keep the existing inbox flag and rollback procedure. No additional model call, persistent copy or write is required. Run the connected command above and the [finding tests](../../apps/web/src/app/components/agents/InboxFinding.test.tsx) for stale responses, scope loss, retry and expiry.

Verification passed with 76 targeted web tests and a signed-in Linux Chromium production build using synthetic data. At 320, 390 and 1440 pixels the reviewer could inspect both document versions and the playbook text, close with Escape and return focus to the trigger. The 1440-pixel test also resized the panel by keyboard and resumed the exact Matter run. The example increased by 17 days and exceeded the limit by 2 days. Withdrawal between reads was tested with a simulated scope loss. Live revocation, Windows and human acceptance remain unverified for this panel.

### Phase 6B.3 · Task sidebar · AG02 and AG03

A reviewer switching between Matters needs to retain the filtered list and verify the selected revision. The [Harvey agent workflow](https://www.harvey.ai/platform/agents) highlights explicit review points. Use [LobeHub task sidebar source](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentSidebar/Task) for the grouping and navigation, keeping private reads and decisions in NorthWrit. Use pinned source for subsequent Agents and LexHub components. Record each component as copied, adapted, integrated or newly implemented. Obtain product approval before substituting a custom workspace implementation.

The [component record](../../apps/web/src/app/components/agents/lobehub/README.md) lists modifications and unresolved commercial license and distribution requirements. Keep this evaluation local. The inbox switch only controls visibility.

**Acceptance.** From a filtered inbox, open a finding, collapse and reopen Tasks by keyboard, inspect the clauses and return to the same filtered row. Confirm the same Matter destination. Use the [integration tests](../../apps/web/src/app/components/agents/AgentInbox.test.tsx) to switch between Matters, keep finished work reachable and drop private content after access loss. The selection is local to the inbox and its authorized library response. No upstream credentials, tasks or storage are used.

**Local verification.** All 78 targeted web tests passed. The isolated Linux Chromium production journey verified keyboard collapse and reopening, evidence at 320, 390 and 1440 pixels, restored filter and focus, and the original Matter handoff. Multi-Matter switching and access loss were component tests. Windows, live revocation and commercial licensing remain open.

### Phase 6B.4 · My Agents directory · AG04 and AG09

A reviewer needs to find an installed starter by skill or current preset name and reach the correct Matter without reinstalling the starter. [Harvey](https://www.harvey.ai/platform/agents) highlights review of legal workflows. Keep each starter's requirements and scope available before entry. Adapt the pinned LobeHub AgentViewAll files listed in the [source record](../../apps/web/src/app/components/agents/lobehub/README.md).

The local inbox flag enables the directory at `/agents?view=mine`. StarterCatalog restricts installations to the workspace and permitted memo pilot before search. Both layouts use identical actions. The latest visible run remains separate from the current preset because the run may have used another version. No new service, model calls or persistent preferences. The existing flag rollback restores the default presentation. The licensing limitations above apply.

Run the connected library command above and the [Agents page tests](../../apps/web/src/app/%28pages%29/agents/page.test.tsx). Verify both directory layouts with keyboard controls, spaced and unspaced searches, empty results, private preset recovery, and workspace switching. Check that the default directory and LexHub retain their existing behavior.

**Local verification.** All 81 targeted web tests passed. A Linux Chromium production build completed the signed-in LexHub installation, directory search, preset setup and private Matter journey with synthetic data. Both layouts passed keyboard switching and horizontal overflow checks at 320, 390 and 1440 pixels. The browser fixture installed one agent. Two-agent sorting, memo eligibility and workspace changes were covered by component tests. Windows and live pilot use remain unverified.

### Phase 6B.5 · Agent Builder suggestions · AG04, AG05 and AG09

A contract reviewer needs to start a valid notice rule and check its effect before changing a private preset. [Harvey's review and approval step](https://www.harvey.ai/platform/agents) supports retaining an explicit preview. Adapt the [LobeHub welcome and suggestion files](../../apps/web/src/app/components/agents/lobehub/README.md) for the empty description in **Agent Builder → Describe changes**. This local evaluation uses the same inbox build flag and license conditions. Rebuild with the flag off to restore the single example.

The three suggestions use NorthWrit's supported sentence grammar. A selection fills and focuses an empty editor. A reviewer may edit, cancel the preview or explicitly apply the proposed fields. Existing draft recovery, server testing and save checks remain in place. No telemetry, chat history or external model receives the description. General conversational authoring remains out of scope.

Run the connected library command above and the Agents page and notice proposal tests. Check for zero library writes before saving, preservation of private instructions, rejection of an added outbound action and correct keyboard focus. All three choices must parse without a partial edit.

**Local verification.** The 108 targeted tests passed, including all three suggestions, cancellation, manual edits and rejection of a request to email a client. Linux Chromium completed the signed-in production journey using synthetic data. It checked layout at 320, 390 and 1440 pixels and selected the supplier example by keyboard at 390 pixels. Applying the proposal preserved the reviewer note. The run verified zero library writes before saving, draft recovery, private versioning and the Matter handoff. Windows and live model execution were outside this test.

### Phase 6B.6 · Agents sidebar · AG02 to AG05 and AS05

A lawyer moving between a pending decision, a preset and earlier runs needs to see where they are and what is waiting. The header row held seven labels of equal weight. [Harvey](https://eu.help.harvey.ai/release-notes) released a redesigned sidebar in October 2026 that brings agents and recent work together. [W3C guidance](https://www.w3.org/TR/wai-aria-1.2/#aria-current) asks for one current item in a set. Adapt the pinned LobeHub files listed in the [source record](../../apps/web/src/app/components/agents/lobehub/README.md).

The inbox build flag enables the sidebar. Opening Agents replaces the menu in the main sidebar with the Agents sections, as LobeHub does, and a back arrow returns to the main menu at Assistant. The sections are Agent Inbox, then My Agents, Agent Builder and Legal Teams, then Tasks & Runs and Approvals. Resources is pinned below. Settings, Administration and the account menu stay in place. On a phone the sidebar opens over the page and closes after a choice. The collapsed sidebar shows icons. Teams and Runs are renamed only when the flag is on. Their `view=teams` and `view=runs` links are unchanged. New task opens Overview, and existing Overview links still work. Only Approvals carries a count. Conversations and Analytics have no entry until they are built. LexHub is unchanged and opens from the main menu or the Agents footer. Rebuild with the flag off to restore the header row.

**Protected surface.** This changes the global sidebar, which the plan protects. On December 29, 2026 the product owner rejected a second column beside the main sidebar and chose the single panel. The impact is limited to `AppSidebar.tsx`, which shows a menu only when the current page supplies one. Only Agents supplies one, and only with the flag on. The main menu stays mounted while hidden, so its lists keep their state. Routes, permissions and requests are unchanged.

**Acceptance.** Every sidebar entry opens a working view and exactly one entry is current. The pending count matches the authorized response. Old links resolve with the flag on or off. Only one menu shows at a time. Keyboard focus stays in the sidebar when the menu changes, and opening Agents directly does not move focus. There is no horizontal page overflow at 320, 390 and 1440 pixels. The licensing limitations above apply.

**Local verification.** On December 29, 2026 the web suite ran 4,586 tests. One existing Settings export test exceeded its expected polling count while the machine was under load, then passed three times alone. Type checks and scoped lint passed. The connected library journey passed in Linux Chromium against production web builds with the flag on and with it off, using real sign-in, an isolated database and synthetic Matters. With the flag on it opened the sections from the main sidebar, returned through the back arrow, reached LexHub from the main menu, and used the sidebar at 320 and 390 pixels, collapsed and at 1440 pixels. The dark theme was inspected in a screenshot. The run used a scratch copy with `xlsx` 0.18.5 because the pinned package host was unreachable. The collapsed icon spacing was adjusted after that run. Windows, live model execution and commercial licensing remain open.

### Phase 6B.7 · Agent Builder pages · AG05 and AG09

A reviewer returning to one setting had to find it in a single long form. LobeHub gives each part of an agent its own page and keeps one editing session, with the Builder docked beside it. [LibreChat](https://www.librechat.ai/docs/features/agents) uses one side form. On December 29, 2026 the product owner chose LobeHub for the Builder and Sim for a later visual builder.

With the inbox flag on and Contract Review installed, Agent Builder lists these pages under it in the sidebar. The [Visual Builder](#phase-6b8--visual-builder--ag05-and-ag14) was added next. A page picker replaces that list on phones.

| Page | Settings |
| --- | --- |
| Instructions | Preset name and private reviewer notes. |
| Knowledge | Required evidence and the comparison with the original notice period. Versions are chosen in the Matter. |
| Skills | The two fixed checks, the drafting specialist and the review specialist. |
| Guardrails | Minimum days, preparation attempts and three rules that cannot be changed. |
| Test & Save | Synthetic test, private versions, restore and copy to a Matter. |

The description panel opens beside the page when there is room and follows it on narrow screens. Applying a proposal changes the form only. Links use `view=builder&section=`. An unknown section opens Instructions. All pages share the existing form, API, draft recovery and version records. Models and Tools have no page because neither can be set yet. Firm-wide publishing is not available, so the last page is named for what it does. With the flag off, the single form is unchanged.

**Acceptance.** Edits survive moving between pages and reach one test request. A blocked test links to the setting that needs attention. Two tabs, a lost response and an unsaved proposal behave as before. There is no horizontal page overflow at 320, 390 and 1440 pixels.

**Verification, December 29, 2026.** All 4,589 web tests, type checking and repository checks passed. The signed-in browser journey passed with the flag on and off against real Postgres, permissions and a production web build, using synthetic Matters in Linux Chromium. The run used npm `xlsx` 0.18.5 in a temporary copy because the pinned package host was unreachable. Windows, screen readers, dark mode for these pages and live AI were not checked. No reviewer timing has been collected.

### Phase 6B.8 · Visual Builder · AG05 and AG14

A reviewer could change each setting but could not see where a review stops or which step a setting belongs to. [Harvey](https://help.harvey.ai/articles/workflow-builder) shows a workflow as linked steps, including logic steps. On December 29, 2026 the product owner asked for a visual builder based on [Sim](../../apps/web/src/app/components/agents/sim/README.md) and approved starting it before the pilot. This first part draws the existing Contract Review. The rest of AG14, adding and connecting steps, stays deferred because the server can only run this fixed review.

**Agent Builder → Visual Builder** shows seven steps from Matter evidence to Your decision.

- Selecting a step opens its settings beside the canvas, or below it on narrow screens. They are the same fields as on the other pages and share the same unsaved draft.
- **Report rule** lists the conditions in the order the server checks them. A missing schedule comes first when Completeness Review is selected, then the minimum days. Each stop leads to **No report**.
- After a sample test, the canvas highlights the steps it reached and states the result in words. Any edit clears the highlight.
- Steps cannot be moved, added, removed or reconnected. Nothing new is stored.
- All steps are buttons in reading order, so the canvas works from the keyboard. [React Flow's own keyboard handling](https://reactflow.dev/learn/advanced-use/accessibility) is turned off because it is for moving nodes.

**Acceptance.** Only stops that the settings apply appear. Each test result follows a line that is on the canvas. A finger drag scrolls the page until the zoom changes.

**Verification, December 29, 2026.** All 4,592 web tests, type checking and repository checks passed. The signed-in browser journey passed with the flag on and off against real Postgres, permissions and a production web build, using synthetic Matters in Linux Chromium. It opened a step from the keyboard, edited it, and followed a passed and a stopped sample test on the canvas. Touch scrolling, dark mode and the 320-pixel canvas were checked in a local preview only. The run used npm `xlsx` 0.18.5 in a temporary copy because the pinned package host was unreachable. Windows, screen readers and live AI were not checked.

### Phase 6B.9 · Legal Teams · AS05 and AG10

The Teams view let a reviewer choose two roles but did not show what each role receives, what it passes on or when it stops. [Harvey](https://www.harvey.ai/blog/rebuilding-playbook-review-as-a-multi-agent-system) describes a coordinator that sends rules to reviewers and makes a final check. LobeHub gives a group one settings page and one page per member. On December 29, 2026 the product owner approved using LobeHub's group screens for the existing [Contract Review team](NorthWrit-Phase-6B-Review-Teams.md).

With the inbox flag on, **Legal Teams** opens **Team settings**, with a tab for each of the five members.

- **Team settings** lists the members in working order and ends with the reviewer's decision. It sets the attempt limit, explains when work stops and starts the review in a Matter.
- A member page shows what the member receives, passes on and stops for. The drafting and review roles can be changed. The other three are fixed.
- The choices stay in the page address, so a reload or bookmark restores them. The Matter receives the same values as before and the server checks them again. An invalid link shows the default team and says so.
- Nothing is stored. Agent Builder remains the place to test and save a setup.

Members cannot be added, removed, reordered or given instructions. The server accepts only the fixed roles. With the flag off, Teams is unchanged.

**Acceptance.** Choices survive moving between members and reloading. The Matter opens with the chosen team, and the finished report records it. The handoff text matches the server checks in `workProducts.noticeReview.ts`. The current tab is visible and there is no horizontal page overflow at 320, 390 and 1440 pixels.

**Verification, December 29, 2026.** All 4,594 web tests, type checking, lint and repository checks passed. The signed-in library and team journeys passed with the flag on and off against real Postgres, permissions and a production web build, using synthetic Matters in Linux Chromium. With the flag on, the team journey set both roles on their member pages, prepared a report in a Matter, reopened it with the same roles and attempt limit, and shared it only after an explicit save. The first record of that run was wrong. The [browser runner](../../tests/browser/run-isolated-matter.cjs) had dropped the flag, so the team journey ran with it off. The runner now passes the flag and prints it, and the journey then passed with it on. The first run found that opening a member from the keyboard lost focus. That is fixed and covered by both suites. Dark mode was checked in a local preview only. The run used npm `xlsx` 0.18.5 in a temporary copy because the pinned package host was unreachable. Windows, screen readers and live AI were not checked.

### Phase 6B.10 · LexHub sections · AS05, AG04 and AG05

A lawyer could add an agent from one long Discover card but had no page to return to, share or compare, and the skill behind it was described only under Agents → Resources. [Harvey](https://www.harvey.ai/blog/built-by-lawyers-tailored-by-you) offers a library of ready-made agents to start from. [Clio](https://www.clio.com/blog/clio-launches-vincent-skills/) presents skills as named procedures that a firm applies consistently. NorthWrit adopts both ideas for the resources it can run today. On December 29, 2026 the product owner approved using LobeHub's marketplace screens for Agents, Legal Skills and Installed.

Set `NEXT_PUBLIC_LEXHUB_CATALOG=1` before building the web app. This switch is separate from `NEXT_PUBLIC_AGENT_INBOX`. LexHub then places its sections in the main sidebar, as Agents does. `AppSidebar.tsx` did not change.

- **Agents** lists eligible agents as cards. Each has a page with what it needs, its method and result, its skill, a synthetic example, your setup status and publisher details. Adding one opens its page.
- **Legal Skills** explains each procedure, its limits and the agent that uses it. A skill comes with its agent and cannot be added alone, because the server installs agents only.
- **Installed** lists your agents in this workspace with their setup status. The status never shows a private preset name.

Links to `/lexhub` and `?view=discover` open Agents. A listing link that is unknown, or limited to the Ontario pilot, shows the same unavailable page. Searches stay out of the address because a reader may type client details. [Apps and Connected Apps](NorthWrit-Phase-6C-Google-Drive-Filing.md) need their own build switch. MCP Servers stays hidden.

**Acceptance.** Adding twice sends one request and leaves one entry. Removal needs a confirmation, and adding again restores the saved setup. Matter runs stay available after removal. Someone outside the pilot cannot tell that the memo exists. Keyboard focus follows each page change. There is no horizontal page overflow at 320, 390 and 1440 pixels.

**Verification, December 29, 2026.** All 4,601 web tests, type checking, lint and repository checks passed. The signed-in library journey passed with both switches on, with only LexHub on and with both off. The team journey passed with both on. Each used real Postgres, permissions and a production web build with synthetic Matters in Linux Chromium. The library journey opened every section at all three widths, added the agent, saved a setup version, ran it in a Matter, removed the agent, added it again with its setup and reopened the earlier run. Two early attempts failed because the test reloaded the app 15 times and reached the API request limit. The test now moves between pages with links and the limit is unchanged. Only the unit tests cover the listed memo, because the journey has no pilot reviewer. Dark mode was checked in a local preview only. The run used npm `xlsx` 0.18.5 in a temporary copy because the pinned package host was unreachable. Windows, screen readers and live AI were not checked.

### Phase 6B.11 · Agent permissions · AS05, AG03 and AG10

**Problem.** The server accepts only fixed skills and specialists, but a firm could not say which of them its people may use, or stop one after a problem. [Harvey](https://help.harvey.ai/articles/accessing-admin-settings) gives administrators control over which features each role can use. [OWASP](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/) recommends least privilege for each agent tool. LobeHub sets skills per agent, and no workspace-wide control was found in its documentation. NorthWrit adopts one firm-wide allow list that the database enforces. On December 29, 2026 the product owner approved this step, its migration and an administrator page under Agents.

**What an administrator does.** With the inbox flag on, owners and administrators of a firm workspace see **Permissions** in the Agents sidebar. They can withdraw or restore the notice comparison skill, either drafting specialist and either review specialist. The page says what will stop before saving and lists the last ten changes with who made them. Everything starts allowed.

**What the server enforces.** [The migration](../../apps/api/migrations/20261229_01_agent_permissions.sql) stores each change as a new row and never edits one.

| Moment | When a needed part is withdrawn |
| --- | --- |
| Add the agent, start, retry, test, save, restore, copy or enable | Refused with `agent_withdrawn`. Unsaved Builder edits stay on screen and a private draft can still be saved. |
| Queued or running review | Stops as interrupted, with the reason in its history. The worker checks when it loads the evidence and again before it stores the report. |
| Report waiting for a decision | The report and evidence are withheld and cannot be shared. Restoring the part inside the 30-minute review window brings the decision back. |
| Report already saved to the Matter | Unchanged. |

A start or decision and a policy change take a lock on the same organization, so one finishes before the other is checked. Two administrators saving at once cannot overwrite each other. The second must refresh.

**Limits.**

- It covers Contract Review. The Research Memo pilot and model routes are not included.
- The fixed members of the team can be stopped only by withdrawing the skill.
- An editor's own notice comparison in a Matter does not use an agent, so it stays available.
- Personal workspaces have no administrator and no policy.
- Permissions apply to the whole workspace, not to individual people or roles.

**Existing screens.** The Matter review panel gained one message and hides its sharing and retry buttons when a part is withdrawn. Administration and Settings screens did not change. Each change also appears in the firm's activity history.

**Acceptance.** Members, other firms and personal workspaces cannot change the policy. A withdrawal stops new, queued, running and waiting work, and a team that does not use the withdrawn part still runs. Repeating a confirmed request starts nothing new. There is no horizontal page overflow at 320, 390 and 1440 pixels.

**Verification, December 29, 2026.** All 4,610 web tests, the API tests, type checking, lint and repository checks passed. The [database exercise](../../apps/api/scripts/verify-matter-agents.cjs) passed on a fresh schema and on one upgraded from the previous release. It covered members, another firm's user, a personal workspace, two administrators saving at once, and withdrawals before a start, while queued, while running and while a report waited. The signed-in library journey passed with both switches on, with only LexHub on and with both off. The team journey passed with both on. Each used real Postgres, permissions and a production web build with synthetic Matters in Linux Chromium. With the inbox flag on, the library journey withdrew the skill from the keyboard, found the waiting report withheld in its Matter, restored the skill and saw the report return. Its first run failed because the new steps reloaded the app too often and reached the API request limit. The test now uses links and Back, and the limit is unchanged. Dark mode was not checked for this page. The run used npm `xlsx` 0.18.5 in a temporary copy because the pinned package host was unreachable. Windows, screen readers and live AI were not checked.

### Phase 6B.12 · Tools · AG05 and AS05

**Problem.** An editor could not see what each specialist may do, and an administrator could stop a whole specialist but not one operation. [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet) recommends an allow list for each tool. [Harvey](https://eu.help.harvey.ai/release-notes/simplified-sharing-in-agent-builder) documents who may run or edit an agent, and no control for each tool was found. LobeHub gives each agent a Tools page with one switch per tool. NorthWrit adopts that page for its own operations.

**What an editor sees.** **Agent Builder → Tools** lists the operations of each specialist in the chosen team. One is optional today, the change from the original notice period, and it has the only switch. The rest are marked Required because the worker rejects a review without them. The setting moved here from Knowledge and stays available on its Visual Builder step. Replacement wording follows the drafting specialist, so the page links to Skills.

**What an administrator controls.** **Permissions** has a Tools group. Withdrawing the change from the original period stops only setups and reviews that include it, at the same moments as a [withdrawn specialist](#phase-6b11--agent-permissions--as05-ag03-and-ag10). An editor can turn the tool off and test again. [The migration](../../apps/api/migrations/20261229_02_agent_tools.sql) adds the tool to the list the database checks.

**Limits.** No tool sends, files or reads anything outside NorthWrit. [Filing to Google Drive](NorthWrit-Phase-6C-Google-Drive-Filing.md) is a separate action that the reviewer takes after approval, and agents cannot start it. A switch for a required operation would do nothing, so none is shown.

**Verification, December 29, 2026.** The database exercise covered withdrawing and restoring the tool. The signed-in journey turned it off in **Permissions** and restored it. The [combined record](#verification-for-6b13-6b14-6d1-and-6e1) lists every check and what was not checked.

### Phase 6B.13 · Versions · AG09

**Problem.** An editor could save and restore versions but could not stop a faulty one, or see what happened to each. [Dify](https://docs.dify.ai/en/cloud/use-dify/build/version-control) lists published versions and restores one into a draft. LobeHub shows an agent skill's versions on a timeline. No suspend control was found in either. NorthWrit adopts the timeline and adds the [lifecycle rules](NorthWrit-Phase-6-Implementation-Plan.md#version-lifecycle-and-audit) in the database.

**What an editor does.** **Agent Builder → Versions** lists saved versions, newest first, with their settings, state and the editor's own review counts.

| Action | Effect |
| --- | --- |
| Suspend, with a reason | Matter setups using the version cannot be tested, enabled or run. Queued and running reviews stop as interrupted. An unshared report is withheld. |
| Resume | Checks the firm's permissions first. Setups work again. A withheld report returns if its review time has not run out. Stopped reviews need **Retry preparation**. |
| Retire | Permanent. Setups cannot start another review. Reviews already started can finish, unless the version was suspended when it was retired. |
| Restore as new version | Copies the settings to a new version after checking the firm's permissions. A suspended version must be resumed instead. |
| Copy to new draft | Copies settings only. The draft needs its own test. No Matter, access or approval is copied. |

**What the server records.** [The migration](../../apps/api/migrations/20261229_03_agent_versions.sql) keeps one row per change with the person, time, reason, firm permission revision and the sample test that allowed a release. The page shows the latest 20. A refused change goes to the activity history with the version and the error code. Someone without access to the workspace cannot write there.

Suspending and retiring stay available while a draft is open, and unsaved Builder edits survive. If another tab changed the draft meanwhile, the next save reports the conflict.

**Limits.** Versions are private to their editor. An administrator stops a skill, specialist or tool for everyone with Permissions. Firm publishing is Phase 6D.

### Phase 6B.14 · Compare versions · AG05

**Problem.** One sample test shows what one version does with one set of terms. An editor changing a threshold needs to see which outcomes change.

**What an editor does.** **Versions → Compare versions** runs two saved versions on the same six synthetic examples and marks each different result. The examples cover terms above, just above, at and under the limit, a shorter period that is still above it, and a missing schedule.

**What the server records.** [The migration](../../apps/api/migrations/20261229_04_agent_evaluations.sql) stores one result per version, example set and firm permission revision, with the time it took. The sample test and the comparison use the same database rule. Withdrawing a part marks the affected version as unable to run. Results from an earlier permission revision are not shown.

**Limits.** It checks the rule only, with no model call. Withdrawn sources and unsupported claims need real evidence, so the Matter test and the worker cover those. It compares outcomes and does not judge them. Expected legal results need a qualified reviewer.

### Phase 6B.15 · Can the local model read notice clauses? · AG05

**Question.** Contract Review runs on rules and accepts a few fixed sentences. A model-backed step would let it read ordinary wording such as “ninety (90) days’ prior written notice”. A **Models** page makes sense only once such a step exists.

**Test, December 29, 2026.** `ollama/qwen2.5:3b`, the research pilot's local model, read 32 synthetic clauses on four CPUs. Seventeen state one no-cause notice period in days. Two prompts were written against the first 16 clauses, then tried on 16 new ones. An answer counted only if its quote appeared exactly in the passage and contained the number.

| Prompt | Periods found | Wrong answers that passed the check | Average time |
| --- | ---: | ---: | ---: |
| Ask for the period directly | 14 of 17 | 5 of 32 | 4.5 s |
| Classify every period first | 6 of 17 | 0 of 32 | 8.8 s |

The direct prompt read cure and insolvency periods as notice periods, and chose one figure when the clause had two. An exact quote does not catch that. The stricter prompt missed most real periods. [Clauses, prompts and answers](evidence/phase-6b-clause-reading-20261229.json).

**Decision.** Do not add this model to Contract Review. There is no Models page, because no step would use it. The review keeps its rules. A later attempt needs a stronger permitted model, more clauses with answers set by a qualified reviewer, and a step where the reviewer confirms the quoted clause. That step belongs in the Matter's Contract Review form, which the product owner asked to keep unchanged.

**Limits.** This is a small developer-written sample, not a legal evaluation. It says nothing about the memo pilot or other models.

### Phase 6D.1 · Share a setup with the firm · AS04, CN03 and CN06

**Problem.** Each lawyer rebuilt the same Contract Review settings. [Clio](https://help.clio.com/hc/articles/50043205675035) sends a request for firm-wide use to an administrator, who publishes it or asks for changes. [Harvey](https://help.harvey.ai/articles/manage-workflow-permissions-and-sharing) describes administrator approval for shared workflows. NorthWrit adopts that step because a shared setup affects other people's Matters.

| Step | Who | Rule |
| --- | --- | --- |
| Share a saved version from **Versions** | Its editor | Sends the name, settings and a short purpose. Private reviewer instructions, Matters and reviews are never included. One submission waits at a time. |
| Approve or send back in **Permissions** | Owner or administrator | Sending back needs a reason, which the editor sees. Every part must be permitted at approval. |
| Use it from **My Agents** or **LexHub → Agents** | Any member with Contract Review installed | Saves a private copy as the member's next version. It grants no Matter access and needs its own Matter test. |
| Update | The member | A newer approved release is offered. Nothing changes until the member accepts it. |
| Withdraw, with a reason | Owner or administrator | Every copy of that release stops. Queued reviews stop, unshared reports are withheld and the copy cannot be restored or copied. An earlier approved release is offered again. |

[The migration](../../apps/api/migrations/20261229_05_firm_agents.sql) keeps every submission as its own row. Decisions also go to the firm's activity history.

**Limits.** An administrator can approve their own submission, because small firms may have one administrator. Copying a shared setup to a new draft makes an independent setup that a later withdrawal does not reach. Permissions still does. Shared setups cover Contract Review settings only. Knowledge collections, Prompt Library, client delivery and package signing are not built.

### Phase 6E.1 · Schedules · AG06

**Problem.** A lawyer who wants a review repeated had to remember to start it. [Filevine](https://support.filevine.com/hc/en-us/articles/47890028699675) starts workflows on a schedule or an event. NorthWrit adopts the schedule and keeps the same checks and private decision as a manual start.

**What an editor does.** **Tasks & Runs → Schedules** starts an enabled Matter setup every day, on weekdays, weekly or monthly, at a local time in a named zone. The editor can edit, pause, resume or delete it. The page shows the next time, or why there is none, and the last five outcomes.

| Case | Behavior |
| --- | --- |
| Clocks change | The review keeps its local time. A skipped time moves forward by the gap. A repeated time runs once. |
| Two workers see the same time | One row lock and one recorded outcome for each planned time. |
| The last review is still open | Skipped, so undecided reports do not pile up. |
| NorthWrit was unavailable for over an hour | Recorded as missed. The next planned time still runs. |
| Access lost, Matter archived, setup changed, part withdrawn, version stopped or evidence changed | The schedule stops, records the reason and shows a count beside **Tasks & Runs**. Resuming checks everything again. |

[The migration](../../apps/api/migrations/20261229_06_notice_schedules.sql) starts reviews through the same database function as **Run now**. The worker looks for due schedules every 30 seconds and does nothing while the job queue is off.

**Limits.** A schedule belongs to the person who made it and does not move to another editor. If they lose access, it stops and another editor makes their own. Each person can keep 20. Event triggers (AG12), Deadline Watch (AG07), Intake (AG08) and Self-Service (AG13) are not built.

### Verification for 6B.13, 6B.14, 6D.1 and 6E.1

**December 29, 2026, on the combined code.**

- All 4,621 web, 178 shared client and 5,337 API tests passed. Another 101 API tests skipped themselves. Type checks and lint reported no errors.
- The database exercise passed on a new Postgres database and on one upgraded from the previous schema. It suspended, retired and compared versions, approved and withdrew a shared setup, and started a scheduled review that the worker completed. It also covered all five reasons a schedule stops, using an archived Matter for lost access. It moved the planned time and called the schedule function directly. Unit tests cover the worker’s 30-second timer.
- The signed-in library journey passed with both build switches on, both off and only LexHub on. The team journey passed with both on. They used a production web build, real sign-in and storage, and synthetic Matters in Linux Chromium. With the switches on, the journey shared, approved and withdrew a setup, then added, paused and deleted a schedule. It did not wait for a scheduled time to arrive.
- The first combined journey reached the product limit of 300 requests in 15 minutes. **Schedules** had reloaded on every activity refresh. It now reloads only when activity changes. The longer journey still runs with a limit of 450 for its single address. The product default did not change.
- The journeys ran in a temporary copy with `xlsx` 0.18.5 from npm, because this environment cannot reach the site that serves the locked version.

**Not checked.** Windows, screen readers, live AI, a schedule left running until its time arrives, and legal quality. Expected results for the comparison examples still need a qualified reviewer.

### Data flow for the first delivery

Read [the authorized library](../../apps/api/migrations/20261227_01_private_review_reuse.sql#L238-L254) through [the existing hook](../../apps/web/src/app/components/agents/useAgentLibrary.ts). It supplies up to ten recent rows, up to ten pending decisions and a separate pending total. Preserve deadline order, deduplicate by run ID and label searches as limited to loaded rows. Keep full history accessible by Matter. Derive updates from authorized runs only. New assignment feeds require separate approval. Enable the existing activity refresh behaviour while Agent Inbox is visible.

Fetch selected evidence through the existing [notice run API](../../apps/web/src/app/lib/northwritApi.ts#L4874-L4885) using Matter, work product, version and run identifiers. Clear old data before rendering a new selection, ignore late responses and stop displaying restricted content on access loss. If an excerpt cannot be verified, explain why and offer a safe return. No new identity provider, database, worker, outbound calls or schema migration is proposed.

## Acceptance and safe rollout

**Proposed success criteria.** On the same synthetic cases, compare the current and proposed layouts with reviewers. Record time to the correct passage, navigation steps, incorrect selections and help needed. Require the passage to open in one action from a finding, every decision to reach the intended revision and zero unauthorized disclosures or duplicate writes. Keep the existing layout if the trial introduces errors or makes the task slower. Agree on the review sample and performance budget before implementation.

### Verification checklist

| Area | Required evidence before switching views |
| --- | --- |
| Protected modules | Compare Assistant conversations and activity, Matter opening, Library access, Workflow launch and history, Settings and Administration before and after. Verify the same roles, deep links and outcomes. No global CSS, routing or account changes. |
| Navigation | Reopen the same run from Assistant, Workflows, Matter and Agents. Test all seven existing Agents views, legacy catalog links, browser Back, keyboard focus, dark mode and 320, 390 and 1440 pixel widths. |
| Confidentiality | Switch accounts or workspaces during a read. Revoke membership, replace a source and expire a checkpoint. Inspect storage, URLs, requests and logs for private text. No stale evidence may survive. |
| Recovery | Disconnect, refresh, stop, retry and decide from a second tab. Confirm the run state and count against durable records. A lost response triggers reconciliation before another write. |
| Connected tests | Extend the [library journey](../../tests/browser/e2e/matter-library-acceptance.spec.ts), [team journey](../../tests/browser/e2e/matter-team-acceptance.spec.ts) and [memo journey](../../tests/browser/e2e/matter-memo-acceptance.spec.ts). Use isolated services, synthetic records and production web builds. Verify AI steps with live inference and recorded citations. |
| Platform and cost | Start with web. Check Windows shell compatibility and preserve the separate Phase 7 Windows acceptance gate. Compare bundle size, latency and request counts. Record unknown costs explicitly. |

### Release and rollback

Use separate reversible switches for Agents and LexHub, initially off. Preserve the existing route parameters and components. Freeze changes during an active edit or decision. Apply a switch at a safe navigation boundary so an in-memory draft is not discarded. Stop rollout on a permission failure, wrong citation, missing decision or duplicate action. Restore the affected view, reconcile pending actions and reopen the same run without starting a new one.

Product, legal, security and operations record results against the [pilot register](NorthWrit-Phase-2A-Pilot-Scope.md). This proposal leaves pilot sign-off, general Agent Chat, new provider controls and the remaining [Phase 6 gates](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) open.
