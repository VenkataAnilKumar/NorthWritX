# NorthWrit feature navigation

Updated: December 29, 2026

The shared Home sidebar includes six destinations. See the [Agents walkthrough](../07-implementation/NorthWrit-Phase-6B-My-Agents.md) and [LexHub catalog](NorthWrit-LexHub.md) for the supported subset.

## Primary navigation

Home order — **Assistant · Matters · Library · Workflows · Agents · LexHub**

| Destination | Purpose | Availability |
| --- | --- | --- |
| Assistant | Interactive questions, research and drafting | Existing Assistant; expanded research remains planned |
| Matters | Context and deliverables for a specific legal engagement | Existing project-backed workspace; fuller matter model is Phase 4 |
| Library | Reusable files, templates, playbooks and firm knowledge | Existing files/templates/playbooks; governed firm knowledge remains planned |
| Workflows | Repeatable review and drafting processes | Existing saved workflows and reviews; expanded capabilities remain planned |
| Agents | Find a Matter, choose an agent and resume private work | Overview, My Agents, Agent Builder, Teams, Runs, Approvals and Resources |
| LexHub | Discover, evaluate and install resources | Discover and Installed for eligible NorthWrit Official starters. An [opt-in build](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b10--lexhub-sections--as05-ag04-and-ag05) shows Agents, Legal Skills and Installed |

Settings, role-restricted Administration and Account remain at the bottom. In the target design, workflows may invoke agents, and runs can be linked to the relevant matter. These interactions require implementation and acceptance. A workflow defines a repeatable process; an agent is an execution capability with its own access, lifecycle and review controls.

## Proposed sections

| Parent | Section names | Boundary |
| --- | --- | --- |
| Assistant | Chat; Research | Research may expose CiteCheck and Beacon when implemented |
| Matters | Overview; Documents; Conversations; Reviews; Drafts & Approvals; Tasks; Facts & Timeline; Requests | Overview/settings is implemented locally in the [4C subset](../07-implementation/NorthWrit-Phase-4C-Overview-Verification.md); existing Documents/Conversations/Reviews stay available. Other sections and full journey acceptance remain pending |
| Library | Files; Templates; Playbooks; Knowledge | Phase 5 adds authorized source selection. Phase 6 adds governed firm-wide collections and Firm Packs. |
| Workflows | Saved Workflows; Review Grid; **Contract Intelligence** | Review Grid builds on existing tabular review; Contract Intelligence groups contract-focused workflows |
| Agents | Agent Inbox · My Agents · Agent Builder · Legal Teams · Tasks & Runs · Conversations · Approvals · Analytics | An [opt-in sidebar](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b6--agents-sidebar--ag02-to-ag05-and-as05) replaces the main menu with the delivered sections while Agents is open. Conversations and Analytics stay hidden until built. Recent Matters and Recent Activity are shortcuts. Keep Resources links available. See the [delivery sequence](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#delivery-sequence-and-architecture). |
| LexHub | Agents · Legal Skills · Apps · MCP Servers · Connected Apps · Installed | Teams appear under Agents. [Catalog ownership](NorthWrit-LexHub.md#target-catalog) separates installations from private accounts. |
| Settings | Account · Models & Provider Keys · Memory · Connectors · Plugins · Appearance · Security · Advanced | The Connectors section manages private connections today. The planned Plugins section manages tool versions and restrictions. |
| Administration | Members & Access; Shield Policies; Audit; Insights | Shield and Insights are planned; access follows actual roles and policies |

Folio names the planned version-bound draft/approval capability. CiteCheck names citation verification; Beacon names monitoring; Shield names policy enforcement. Use plain-language labels for navigation and show these capability names where their specific behavior is available.

## Navigation ownership and scope

Each view uses the same resource identity and access checks.

- **LexHub → Installed** tracks the approved resource version and links to its owner. **Settings → Connectors** manages accounts. **Settings → Plugins** will manage tool configuration. **Agents → Resources** will link those tools to an agent under current permissions.

- **Matter Reviews** lists reviews associated with the selected matter. **Workflows → Review Grid** is the cross-matter entry for review setup and authorized review results. Opening the same review from either place retains its ID, evidence, version and access checks.
- **Library → Playbooks** owns reusable rule definitions. **Workflows → Contract Intelligence** selects approved rules and sources for a contract workflow; it does not create a second playbook library.
- **Library → Knowledge** selects authorized matter documents, precedents, playbooks and permitted research sources. Source links resolve to exact versions and passages under current access rules. Firm-wide collections follow in Phase 6.
- **Workflows → Saved Workflows** owns reusable process definitions. **Agents → Runs** owns the execution view. A workflow invocation should link to the same run, not duplicate its history.
- **Matter Drafts & Approvals / Folio** reviews a work-product version. **Agents → Approvals** reviews an executable plan/action/payload. One approval does not automatically authorize the other.
- Matter-scoped runs must preserve the selected matter and authorized resources. Any supported run outside a matter needs an explicit workspace/resource scope; it cannot silently inherit broader access. Schedules recheck scope at execution time and account for owner offboarding.

Tasks, Requests, Facts & Timeline and Insights each need a separately defined functional increment. The settings labels describe proposed groups.

## Contract Intelligence

The approved product/section name is **Contract Intelligence**, replacing the proposed navigation label “Contract Review.” Ordinary descriptions of reviewing a contract remain valid.

Its proposed scope includes:

- Contract review and playbook checks.
- Source-backed deviations and proposed redlines.
- Comparison across negotiation rounds.
- Obligation and key-date extraction.
- Portfolio insights and precedent comparisons.

These are not all delivered today. Existing playbook, tabular review, document-version and Word editing building blocks need model/client acceptance. Integrated contract review belongs with Phase 5 evidence-backed legal work. Negotiation intelligence, operational obligation tracking and portfolio analytics are extensions needing separate scope decisions. The section name alone does not establish a contract lifecycle management product.

## Agents

Assistant is the proposed entry point for the Master Agent. Use Agents to manage Skills, specialist configuration and run history. [Agent and workflow design](NorthWrit-Agent-Workflows.md)

Today `/agents` shows private activity across accessible Matters and keeps existing Matter links. Lawyers can [save and reopen a notice workflow](../07-implementation/NorthWrit-Phase-6B-Agent-Builder.md), choose a comparison step and test synthetic terms before choosing a private or saved review. The Matter copy requires editor rights and a separate evidence test. The sections below describe the wider target.

| Proposed tab | Primary task |
| --- | --- |
| Overview | Resume recent work and see pending decisions within the current workspace. |
| My Agents | Open prebuilt, personal, firm-shared and approved connected agents. |
| Agent Builder | Configure the Contract Review starter, add private reviewer instructions and test a draft before versioning. Matter → Build Agent tests the copy against a saved notice review. Creation from a description remains planned. |
| Teams | Choose the drafting and review roles and attempt limit for [contract notice reviews](../07-implementation/NorthWrit-Phase-6B-Review-Teams.md). Other handoffs and checkpoints are planned. |
| Runs | Inspect progress, evidence, history, costs and failures. Manage schedules and view analytics. |
| Approvals | Review the exact plan, action or outgoing content. Keep Folio approval separate. |
| Resources | Assign approved skills, knowledge, connectors and plugins. Open Library for source management and Settings for configuration. |

Schedule creation and execution must recheck current permissions. Approval must correspond to the actual plan/action/payload, and retries must avoid duplicate external effects. A dedicated Approvals section does not replace approval at the point of action or imply every operation universally requires approval.

## Platform comparison

These are functional counterparts, not claims about each vendor's exact sidebar or NorthWrit feature parity.

| NorthWrit destination/feature | Harvey counterpart | Filevine / LOIS counterpart | Clio counterpart |
| --- | --- | --- | --- |
| Assistant | Assistant/Threads, Knowledge | LOIS analysis, research and drafting | AI research, analysis and drafting |
| Matters | Spaces and client matters | Case/matter workspace | Matter management |
| Library | Vault and Knowledge Bases | Documents and reusable firm resources | Documents and templates |
| Workflows | Workflows and Review Tables | Case workflows and Routines | Intake/document/practice automation |
| Agents | Agents and Agent Builder | LOIS agents, Skills and Routines | AI-assisted operations; equivalent standalone builder not verified |
| Contract Intelligence | Contract Intelligence | LOIS contract work and document workflows | Contract/document drafting and practice workflows; portfolio intelligence parity not established |
| Connectors | Connector Library/Ecosystem | Integrations | App integrations/APIs |
| Administration / Insights | Command Center and access controls | Administration/reporting | Firm administration/reporting |

See the [current implementation map](../03-market/NorthWrit-Harvey-Implementation-Map.md) for detailed evidence and gaps, and the [three-platform comparison](../03-market/NorthWrit-Harvey-Filevine-Clio-Comparison.md) for vendor research boundaries.

## Delivery rules

Preserve existing routes, stored IDs, permissions, data and package boundaries during implementation. Show only functioning sections; do not rename a source requirement ID or treat a naming decision as a completed feature. Web/Desktop share navigation; Word remains its own client with documented scope limits. [The implementation plan](../07-implementation/NorthWrit-Implementation-Plan.md) governs delivery order.
