# NorthWrit product catalogue

Reviewed November 14, 2026 against application baseline `7c08dba`. Matters, legal pilot, Agents and planned-work entries were refreshed December 29, 2026 against `78adcf0e` from source and recorded verification. This catalogue describes capabilities present in the source and existing engineering guides. Availability depends on instance configuration, workspace, permissions and client. Neither review executed browser, provider or Office acceptance journeys.

Use the [user guide](../guides/user-guide.md) for everyday tasks, the [administrator guide](../guides/administrator.md) for setup and permissions, and the [capability matrix](../04-specs/NorthWrit-Capability-Matrix.md) for the remaining product requirements.

## Capability status

**Source-supported** means the current application contains the surface and supporting implementation; it does not mean every path has been validated in a running instance. **Configuration-dependent** means a provider, credential, service or client setup is also required. **Bounded pilot** means a narrow implementation passed its recorded checks with synthetic data; it does not establish the full requirement. **Planned** means the requirement is not established by the current baseline.

| Capability | Current surface | Availability and boundary |
|---|---|---|
| Account and authentication | Sign-up, confirmation, sign-in, recovery, security settings | Source-supported; email, OAuth, SSO and MFA depend on configured services and policy |
| Personal and organization workspaces | Workspace switcher; organization settings | Source-supported; organization membership is distinct from item access |
| Matters and folders | Matters | Source-supported; client, jurisdiction and status fields, Overview and access checks. Phase 4 was [accepted for the verified web scope](../07-implementation/NorthWrit-Phase-4E-Acceptance-Verification.md#phase-4-closeout-checklist) |
| Saved drafts and revisions | Matter → Drafts | Source-supported; immutable revisions, pinned sources, comparison, private recovery and draft DOCX export |
| Contract notice review and Folio approval | Matter → Drafts → Contract Intelligence | Bounded pilot; rule-based check of supported notice wording, then approval and DOCX export of the exact revision |
| Assistant and history | Assistant; History; project conversations | Configuration-dependent; requires an available model and authorized context |
| Library and templates | Library; files; template and preset screens | Source-supported; document processing requires storage and relevant workers |
| Document processing and search | Upload status, document viewers and search tools | Configuration-dependent; extraction is not a guarantee of complete OCR or semantic search |
| Tabular Reviews | Review list/detail and project review screens | Configuration-dependent; extraction and chat have separate execution/access rules |
| Drafting and editing | Document views, Assistant tools and Word | Configuration-dependent; lawyer review remains necessary |
| Playbooks | Playbooks | Configuration-dependent; imported guides and rule-based review require a model |
| Workflows and add-on packs | Workflows; assistant/tabular workflow editors; add-ons | Source-supported building blocks; governed agents and a public marketplace are separate requirements |
| Memory | Settings → Memory; project memory | Optional; scoped reference context, not permission or legal authority |
| Models and provider keys | Settings → Models / Bring Your Own Keys; organization providers | Configuration-dependent; organizational and personal credentials have different scopes |
| Research tools | Settings → Features / Connectors; Assistant | Optional web search and US case-law tools |
| Canadian research and CiteCheck | Matter → Research; claim review in Drafts | Bounded pilot; selected Ontario *Electronic Commerce Act* provisions in one configured Matter. Research is unavailable when the API runs with `NODE_ENV=production` |
| Shield | Matter conversations | Bounded pilot; one configured Matter, local model and pair of document versions |
| Agents and LexHub | Agents; LexHub; Matter → Agents | Bounded pilot; private Contract Review and restricted Ontario Research Memo runs. Agent Inbox is off by default |
| Connectors and external actions | Settings → Connectors | Optional; connection/tool permissions and approval settings apply |
| Administration and audit | Organization settings; My Activity; privacy/data screens | Source-supported; comprehensive legal governance and certification remain separate requirements |
| Export | Document downloads and project export | Source-supported; hashes/signatures have specific limits, described below |
| Word | Word task pane | Configuration-dependent; currently Personal workspace only |
| Desktop | Electron client, including macOS local-mode configuration | Platform-dependent; packaging, signing and local-runtime acceptance require separate validation |

## Workspaces, projects and access

A user can work in Personal and organization workspaces. The selected workspace determines the relevant content and configuration. Organization membership does not grant unrestricted access to all private items. Item ownership, sharing and role checks apply to projects, chats, workflows, reviews and documents.

Matters group documents, folders, conversations, reviews, drafts and research. They use the existing project records, so routes and API paths still say `projects`. A Matter can record a client name, jurisdiction and status (open, on hold or closed). [Phase 4 acceptance](../07-implementation/NorthWrit-Phase-4E-Acceptance-Verification.md) covers the verified web workflow and a bounded AI evaluation. Fact sheets, Matter templates and dashboards, client rooms and ethical walls are outside that acceptance.

Evidence: [project domain](../../apps/api/src/modules/projects/), [access helpers](../../apps/api/src/lib/access.ts), [project access](../../apps/api/src/lib/projectAccess.ts), [organization offboarding](../engineering/organization-offboarding.md).

## Assistant, history and research

Assistant supports streamed model answers, tools and saved conversations; project chat adds project context. A user must select an available model. Reconnecting to a supported server-owned run can replay frames, while an explicit Stop requests cancellation. A dropped connection is not automatically a cancellation or proof of a durable, resumable agent run after process failure.

Web search is optional and controlled under Settings → Features. It is available in Assistant and project chats, not Tabular Reviews or Word. Search choices depend on the model/provider and configured search service. CourtListener is a separately configured connector for US case-law search, fetching and citation tooling. Its presence does not establish Canadian source access or a CiteCheck result. See [Canadian research, CiteCheck and Shield](#canadian-research-citecheck-and-shield) for the separate pilot.

Evidence: [chat](../../apps/api/src/modules/chat/), [project chat](../../apps/api/src/modules/project-chat/), [server-owned runs](../engineering/backend-architecture.md#server-owned-runs), [web search](../engineering/web-search.md), [CourtListener](../engineering/courtlistener.md).

## Library, uploads and document evidence

Library organizes files and templates, including preset contract templates with their own publisher notices. Projects and workflows can also own document assets. Upload sessions coordinate signed staging uploads, completion/sealing and background processing. File transfer completion is distinct from successful processing or extracted text availability.

Document versions retain source paths, hashes and derived text. Search can use stored text with document access checks; extraction failures and incomplete OCR coverage must remain visible. Search over extracted text is not evidence that a separate vector index or a complete hybrid semantic-search product exists.

Evidence: [Library](../../apps/api/src/modules/library/), [upload domain](../../apps/api/src/modules/uploads/), [document domain](../../apps/api/src/modules/documents/), [text extraction/search](../engineering/document-text-search.md), [preset templates](../engineering/preset-templates.md).

## Review, drafting and playbooks

Tabular Reviews organize documents as rows and extraction questions as columns, with cited answers and review chat. Synchronous generation and asynchronous queue-based extraction have different run/cancellation behaviour. Cell output still needs source inspection; stale-evidence handling and version-bound legal approval for review tables remain planned and require their own acceptance tests.

Playbooks can be authored manually or compiled from Word/PDF negotiation guides into structured rules, positions, examples and source references. Reviews use a snapshot of saved rules. Imported source references, rule compilation, replacement and background review have their own failure paths. Drafting and suggested changes are aids for lawyer review; they are separate from the [Folio approval pilot](#drafts-contract-review-and-folio-approval).

Evidence: [Tabular Reviews](../../apps/api/src/modules/tabular/), [playbooks](../engineering/playbooks.md), [document preview engines](../engineering/docx-preview-engines.md), [Word capabilities](../../apps/word-addin/README.md#what-it-supports).

## Drafts, contract review and Folio approval

Matter → Drafts saves plain-text work products as immutable revisions with pinned source versions. Editors can compare revisions and recover their own acknowledged unsaved checkpoints for 24 hours. The ordinary DOCX export remains marked as an unapproved draft.

Contract Intelligence compares a notice period in an agreement and its amendment with one unconditional playbook ceiling. It recognizes specific complete sentences, such as “The notice period is 30 days.”, and rejects other wording. The editor chooses which amendment governs and must own the playbook. No model interprets the contract.

A designated reviewer can request changes to a saved notice report or approve the exact revision. A change to a cited source or the selected rule reopens review. The approved DOCX export rechecks access and evidence before delivery. Folio approval of other work-product types is not established. Product acceptance is recorded; [legal acceptance is on hold](../07-implementation/NorthWrit-Phase-5-Closeout.md#sign-off-record).

Evidence: [work-product domain](../../apps/api/src/modules/work-products/), [draft recovery](../07-implementation/NorthWrit-Draft-Recovery-Verification.md), [contract review](../07-implementation/NorthWrit-Phase-5D-Contract-Review-Plan.md), [Folio approval](../07-implementation/NorthWrit-Phase-5E-Folio-Approval-Plan.md).

## Canadian research, CiteCheck and Shield

- **Canadian research:** a reviewer sets Bearings (question, jurisdiction and as-of date), opens admitted passages and saves a cited memo. The collection holds selected Ontario *Electronic Commerce Act* provisions. An operator must configure one Matter. The API turns this collection off when `NODE_ENV=production`, the default in the [API image](../../apps/api/Dockerfile). The live Research Memo run also requires a configured organization, reviewer and local model.
- **CiteCheck:** a reviewer labels a claim Verified, Unverified or Contradicted against its pinned passage. The application shows Unavailable when an assessment's evidence can no longer be used. It does not label claims automatically. Independent calibration is on hold.
- **Shield:** configuration names one organization, one Matter and two exact document versions. Matter conversations there use one local Ollama model, with an access check and audit record before each send. While Shield is configured, other project chat requests in that organization are refused. Shield does not cover web search, connectors, Tabular Reviews or other outbound paths.

Evidence: [research domain](../../apps/api/src/modules/research/), [Shield policy](../../apps/api/src/modules/project-chat/projectChat.shield.ts), [research plan](../07-implementation/NorthWrit-Phase-5B-Canadian-Research-Plan.md), [CiteCheck plan](../07-implementation/NorthWrit-Phase-5C-CiteCheck-Plan.md), [Shield plan](../07-implementation/NorthWrit-Phase-5A-Shield-Plan.md), [Phase 5 closeout](../07-implementation/NorthWrit-Phase-5-Closeout.md).

## Workflows, tools and memory

Assistant and tabular workflows provide reusable instructions and configured assets. Add-on pack screens and catalogue tools exist. Document the supported package/install behaviour before describing a general plugin sandbox, public marketplace or enterprise agent studio as delivered.

Subagents are delegated tasks within a parent execution and follow the tool, approval and scope limits in the [subagent guide](../engineering/subagents.md). They do not establish every proposed agent scheduling, checkpoint, budget or recovery requirement.

Optional memory consists of private user/workspace Markdown and shared project memory. A separate curator can learn after a conversation becomes quiet. The live answer does not wait for that work. Memory is editable reference context, not a permission grant, instruction authority or citation source.

Evidence: [workflow domain](../../apps/api/src/modules/workflows/), [workflow catalogue source](../../apps/api/src/lib/workflowCatalogSource.ts), [memory](../engineering/memory.md), [memory domain](../../apps/api/src/modules/memory/).

## Models and integrations

The application provides provider adapters and model selection, including configured OpenAI-compatible endpoints and local Ollama options. Which models a user can select depends on available credentials and workspace policy. A model marked local does not by itself prevent other external calls or establish an offline/Local Only deployment.

Connectors are private to the connecting user and scoped to a workspace. Organization owners do not automatically inherit those connections. Google sign-in is separate from consent for Drive, Gmail or Calendar. MCP servers and native integrations have different setup and permission requirements.

Approval behaviour is connector-specific. MCP write approval is configurable; when required, Assistant/project chat can show the proposal, while Word and Tabular Reviews refuse writes needing that approval UI. Google Drive, Gmail and Calendar also use configurable write approval. With approval disabled, permitted writes execute directly; enable **Ask for permission for write actions** to review each proposal. Changing or revoking a connection can invalidate a pending action. Never describe every connector action as universally approved or universally blocked without checking its configuration.

Evidence: [configured models](../engineering/configured-models.md), [provider setup](../engineering/direct-provider-models.md), [connectors](../engineering/connectors.md), [Google Workspace](../engineering/google-workspace.md).

## Administration, lifecycle and export

Organization settings provide members, providers, privacy/data, private-content controls and audit surfaces. Offboarding distinguishes retained shared work, remaining ownership and private archives. Owner-only archive recovery is not general administrator access to private material; follow the documented role rules.

Project export manifests include document-version hashes and accept/reject history. A missing historical hash remains unverifiable. Optional Ed25519 signatures require explicit key configuration and protect manifest integrity; neither a matching hash nor a valid signature proves legal accuracy or reviewer approval.

Evidence: [organization domain](../../apps/api/src/modules/orgs/), [audit domain](../../apps/api/src/modules/audit/), [offboarding](../engineering/organization-offboarding.md), [export verification](../engineering/tamper-evident-exports.md).

## Word and desktop

Word provides document-aware chat, workflows, quick actions and tracked-edit review. Its conversations are separate from web Assistant history. Word currently uses Personal models, memory, workflows and document pickers; organization documents/workflow assets cannot be attached. HTTPS, Office sideloading and a reachable API require client-specific setup.

The Electron desktop shell wraps the web application and adds local window, link, download and connection controls. A macOS local-mode configuration also exists. Model inference, native dependencies, signed distribution and recovery require their own platform checks. Do not equate an unsigned development package or local model connection with an approved offline product.

Evidence: [Word guide](../../apps/word-addin/README.md), [desktop guide](../../apps/desktop/README.md), [current architecture](../06-technical/NorthWrit-Current-Implementation.md).

## Agents and LexHub

The [Agents dashboard](../07-implementation/NorthWrit-Phase-6B-My-Agents.md) shows personal runs, upcoming decisions and accessible Matters. [LexHub](../05-design/NorthWrit-LexHub.md) supports private installation of Contract Review and the restricted Ontario Research Memo. An editor can [build a private notice workflow](../07-implementation/NorthWrit-Phase-6B-Agent-Builder.md), compare the original and amended periods, select drafting and review roles, and leave private instructions. A passing sample test allows versioning. Each Matter copy must pass an evidence test before activation. For a notice review, [Teams](../07-implementation/NorthWrit-Phase-6B-Review-Teams.md) offers a cited comparison with or without suggested wording, a choice of consistency checks and a limit on preparation attempts. A Matter editor decides whether to share the checked draft. Firm administrators can [withdraw a notice skill or specialist](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b11--agent-permissions--as05-ag03-and-ag10), which stops new and unfinished reviews that use it. The Agents sidebar, Agent Inbox, card directory, Agent Builder pages, Visual Builder, Legal Teams pages and Builder suggestions appear only when the web app is built with `NEXT_PUBLIC_AGENT_INBOX=1`. The LexHub sidebar, listing pages and Legal Skills need `NEXT_PUBLIC_LEXHUB_CATALOG=1`.

With the Agent Inbox build switch on, editors can also suspend, retire and compare versions, turn off an optional tool, schedule private reviews and share a setup with their firm after an administrator approves it. These cover Contract Review only.

With `NEXT_PUBLIC_LEXHUB_APPS=1` as well, LexHub adds **Apps** and **Connected Apps**. A Matter reviewer can [file a report they approved to Google Drive](../07-implementation/NorthWrit-Phase-6C-Google-Drive-Filing.md) after an administrator turns the app on. It has been tested against a stand-in for Google Drive, not Google itself.

General step editing, model selection, publishing beyond the firm and other external actions remain open in the [Phase 6 plan](../07-implementation/NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance).

## Planned legal capabilities

The [target LexHub catalog](../05-design/NorthWrit-LexHub.md#target-catalog) separates Apps and MCP Servers from Connected Apps. Installed tracks resource versions. Settings → Connectors already manages private accounts. Plugin management and assignment from Agents remain planned.

Wider Canadian source coverage, Shield enforcement across all outbound paths, approval for other work products and external integrations also remain planned. The proposed agent catalog includes seven workflow candidates. The notice-review pilot covers part of the first, Contract Intake & Review; external filing is available for pilot selection. [Agent and workflow design](../05-design/NorthWrit-Agent-Workflows.md)

The [implementation plan](../07-implementation/NorthWrit-Implementation-Plan.md) records Phase 4 acceptance for the verified scope, bounded Phase 5 product acceptance with legal review on hold, Phase 6 agents and integrations in progress, and Phase 7 pilot validation as planned. The [feature specification](../04-specs/Northwrit_Feature-Spec.md) defines target behaviour; it is not this catalogue's current-availability list.
