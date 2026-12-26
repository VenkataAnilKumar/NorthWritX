# NorthWrit phased delivery plan

Reviewed November 16, 2026 against the merged application/UI baseline `38da785` and documentation baseline `8a6ae5c`. This is a planning review, not implementation or acceptance of future features. The [implementation plan](NorthWrit-Implementation-Plan.md) remains the roadmap authority; this document supplies delivery increments, dependencies and gates.

## Review findings and resolutions

| Finding | Resolution |
| --- | --- |
| Model access was listed as a Phase 7 dependency even though earlier journeys require AI | Move initial model validation before AI-dependent acceptance in Phases 4–6. The initial Ollama scenario has since passed. Broader model acceptance remains open. |
| Unit/build CI could be mistaken for data/access acceptance | Require scoped real-database, migration and browser evidence in Phase 4; the [CI inventory](NorthWrit-CI-Inventory.md) identifies gates still needing adaptation |
| Broad phase descriptions lacked reviewable work packages | Introduce the ordered increments below, each with explicit entry/exit evidence |
| Naming decisions could imply all proposed tabs/features were committed | Keep Agents separate and Contract Intelligence under Workflows, but show only functional sections and record the accepted subset per increment |
| Phase prose overlapped the 105-feature allocation | Preserve every allocation. Phase 5 prepares legal content; installable Firm Packs CN03 belong to Phase 6. Basic selected fact/timeline/client-room requirements are distinct from a full fact graph, guest delivery or orchestration suite |
| Post-pilot ideas lacked selection gates | Retain 27 deferred requirements and treat Phases 8–11 as conditional proposals, not active delivery commitments |

## Baseline and delivery controls

- Phase 1 audit, Phase 3 integration, repository/workspace preparation, the four-tab navigation, visual identity and floating workspace are complete within their recorded scope.
- Phase 2 foundation work is documented. Pilot scope, ownership, and reviewer sign-off remain open.
- Venkata accepted Phase 4's core matter workflow for the verified web and bounded AI scope on December 7, 2026. The connected browser workflow without AI passed on fresh and upgraded databases. The direct notice lookup handled the reworded amendment scenario with a verified citation, and the live missing-fee scenario met its missing-evidence criterion. [Connected acceptance](NorthWrit-Phase-4E-Acceptance-Verification.md) · [Model reliability](NorthWrit-Phase-4-Model-Reliability.md)
- Phase 5 passed the bounded technical journeys and product review. Human legal review and independent CiteCheck calibration are on hold. Phases 6–7 remain planned. Phases 8–11 are conditional post-pilot proposals. [Phase 5 closeout](NorthWrit-Phase-5-Closeout.md)
- The shared Home sidebar has Assistant, Matters, Library, Workflows, [Agents](NorthWrit-Phase-6B-My-Agents.md) and [LexHub](../05-design/NorthWrit-LexHub.md). Phase 5 verified the bounded Contract Intelligence workflow.
- Source-supported AI, Word and connector paths are not automatically accepted. The synthetic demo verified document/project handling, versions/downloads, workflow configuration and web/Electron views; no live model output was evaluated.
- The [capability matrix](../04-specs/NorthWrit-Capability-Matrix.md) and [feature disposition](NorthWrit-Feature-Disposition.md) retain all 105 IDs and priorities. P0/P1/P2 are not implementation phase numbers.
- All 38 P0 requirements form the baseline pilot target. Each P1/P2 requirement needs a documented pilot inclusion or deferred decision; phase allocation alone does not select it. A control needed for the actual chosen workflow cannot be omitted just because its priority is P1/P2.
- The initial planning task did not authorize implementation. Subsequent user instructions authorized local phased implementation, review, tests and commits; the 4B record states its scope. Credential configuration, live AI tests, deployment, publication and existing user-database migration remain outside this increment.

## Cross-platform feature candidates

The [cross-platform feature backlog](NorthWrit-Cross-Platform-Feature-Backlog.md) maps 32 discussion items from Harvey, Filevine/LOIS and Clio to existing requirement IDs, delivery increments and explicit extensions. It covers Contract Intelligence, Agents, intake, tasks, deadlines, facts/timelines, knowledge, clients and commercial operations. Existing allocations and deferred decisions remain authoritative; the vendor comparison is not a mandate to implement every counterpart.

## Entry package for the next implementation increment

Each implementation phase follows **Requirements → Design → Architect → Code → Test → Review**. Keep the outputs with the phase record. [Developer guide](../guides/developer.md#required-delivery-process-for-every-phase)

Before code changes, record the selected requirement IDs, named owner, reviewer, API/schema/UI impact, dependencies, synthetic fixtures, acceptance checks, rollback approach and estimated effort range. Role ownership below is provisional; no named assignee or calendar estimate is invented.

Prepare separate synthetic users, organizations and matters, including private/shared resources, role changes and revoked access. Preserve current user data, IDs, package boundaries, source notices and signed-link compatibility. Adapt isolated test services; never restart the archived standalone cloud baseline or clean unrelated resources.

For a model-dependent increment, an approved provider/model, scoped credentials, allowed data route and usage limit are entry evidence. Use synthetic content for initial evaluation. If unavailable, record the blocked acceptance checks and complete only independent work. A stub can test transport/error behavior but cannot satisfy legal-quality or live-inference acceptance.

## Phase 1 — Audit and reconcile (completed baseline)

**Outcome:** source-backed capability/disposition map and known limitations.

Existing evidence: source audit, product catalogue, 105-feature matrix and verification records. Reopen only the affected audit entries when source or requirements change. The newer 94-row [Harvey implementation map](../03-market/NorthWrit-Harvey-Implementation-Map.md) is research input, not a new list of mandatory pilot features.

**Owner:** domain engineering with product/legal review. **Gate:** each selected requirement has code evidence or a stated gap; no source-supported path is called accepted without execution evidence.

## Phase 2 — Product and Architecture Foundation (restored)

The [Phase 2A pilot scope proposal](NorthWrit-Phase-2A-Pilot-Scope.md), [Phase 2B architecture principles](NorthWrit-Phase-2B-Architecture-Principles.md) and [Phase 2C experience, AI and evidence contracts](NorthWrit-Phase-2C-Experience-AI-Evidence-Contracts.md) provide reviewable scope, architecture and behaviour decision registers. The [Phase 2D delivery and verification plan](NorthWrit-Phase-2D-Delivery-Verification-Plan.md) adds work-package templates, evidence rules, test selection and ownership gates. The four draft outputs do not mark Phase 2 complete.

**Entry:** Phase 1 audit evidence and the existing architecture, requirements, design and verification records. This phase is restored to consolidate decisions; it does not invalidate completed Phase 3 integration or move any of the 105 feature IDs into Phase 2.

| Work package | Output | Closure evidence |
| --- | --- | --- |
| 2A — Product and scope | Target users, pilot journeys, selected IDs, exclusions and competitor-inspired extensions | Explicit inclusion/deferred register and success measures; no automatic inclusion of all vendor features |
| 2B — Architecture and domain principles | Existing app/package ownership, high-level firm/matter/resource model and access rules | Evidence-linked blueprint and unresolved-decision register; detailed Matter schema/API remains 4A |
| 2C — Experience and AI contracts | Approved navigation, design system, source/citation/version/approval expectations and provider-routing decisions | Clear current-versus-planned UI, client boundaries and conditional model/source dependencies |
| 2D — Delivery and verification | Requirement-linked work packages, role ownership, test strategy and entry/exit gates | Named reviewers/owners and resolution gates for blockers; no fabricated acceptance or effort/date commitments |

For the agent pilot, name the lawyer who reviews exceptions. If filing is selected, also name the integration administrator. Record which workflow candidates and external data destinations are selected, and agree on legal quality and response-time criteria.

**Owners:** product/domain engineering with legal, design and access/security review. Named assignees remain to be assigned. **Status:** foundation documents exist; final scope decisions and review closure are not established.

**Exit:** selected journeys trace to requirements, domain owners and acceptance evidence. Decisions required by a work package are closed before it starts; unrelated deferred extensions stay out of its gate. Existing repository organization, branding and UI work is reused rather than repeated. Live model validation is tracked in Phase 4. Phase 2 still requires its own scope, ownership, and review decisions.

## Phase 3 — Application integration and maintenance (completed baseline)

**Outcome:** maintainable applications, shared packages, runtime configuration, root workspace and active CI.

Preserve the existing module facades, authoritative root lockfile and backend-owned worker handlers. Repository preparation and UI milestones are completed unnumbered work; do not reopen them as new phases.

**Owner:** repository/application engineering. **Gate:** affected builds/types/tests and existing CI pass. Packaging, legal quality and deployment guarantees remain distinct from build success.

## Phase 4 — Matter foundation and complete source journey (verified scope accepted)

The [4A Matter contracts and fixtures proposal](NorthWrit-Phase-4A-Matter-Contracts-Fixtures.md) provides the first concrete design package. The [4B metadata verification record](NorthWrit-Phase-4B-Metadata-Verification.md) records local schema/API work and tests. The [4C Overview/settings record](NorthWrit-Phase-4C-Overview-Verification.md) tracks the local UI and synthetic-browser subset, not the complete source journey. The [source-context verification record](NorthWrit-Phase-4C-Source-Context-Verification.md) adds asynchronous state/version safeguards and scoped regression evidence. The [isolated source journey](NorthWrit-Phase-4-Source-Journey-Verification.md) records fresh-stack model-free integration evidence without closing the full 4E gate. The [4D backend record](NorthWrit-Phase-4D-Backend-Verification.md) adds draft/version/export endpoints and fresh/upgrade evidence; the [4D UI record](NorthWrit-Phase-4D-UI-Verification.md) adds the manual editor, immutable history/restore and selected-revision export UI. The [4E acceptance record](NorthWrit-Phase-4E-Acceptance-Verification.md) tracks the connected model-free journey and the queued-upload authorization fix. The [source-link increment](NorthWrit-Source-Download-Revocation-Verification.md) adds current-access redemption for newly issued source links. The [private draft recovery increment](NorthWrit-Draft-Recovery-Verification.md) adds user-owned expiring checkpoints and explicit recovery without changing saved revision history. The [Phase 4 Ollama verification](NorthWrit-Phase-4-Ollama-Verification.md) records successful live inference, a verified amendment citation, draft persistence, and DOCX export on one synthetic scenario. The [Phase 4 gallery](../assets/demo/phase-4/README.md) shows a separate browser run with recorded AI output. The 4E acceptance record defines the accepted scope. Broader model evaluation, real Office-host verification and pilot-wide approvals belong to their selected work packages.

**Entry:** reviewed work package, selected Phase 4 IDs, isolated database/browser fixtures and the [extension map](NorthWrit-Phase-4-Extension-Map.md). Live AI acceptance additionally requires the model entry package.

| Increment | Deliverable | Dependency and exit evidence |
| --- | --- | --- |
| 4A — Contracts and fixtures | Define matter/client/reference/jurisdiction/practice/status/team fields for the selected scope; audit existing project fields; specify legacy-record mapping and API contracts | Product/domain approval of the data contract, role matrix and positive/negative fixtures before a migration |
| 4B — Matter identity and access | Incremental schema/API changes where required; reuse project IDs/URLs and current role helpers; add selected matter settings | Fresh and supported-upgrade database tests, schema ledger/RLS checks and denied cross-organization/matter access |
| 4C — Overview and source context | Useful Overview, current matter indicator, Documents/Conversations/Reviews, upload/processing states and authorized search | Browser navigation/switching/back links; failure/retry/empty states; sources and versions remain bound to the selected matter |
| 4D — Work product and export | Save outputs, revisions and evidence references; draft/Folio history and DOCX export for the selected Phase 4 contract | Correct source/version links, download/export authorization and documented signed-URL lifetime; editing/history does not imply Phase 5 approval |
| 4E — Matter acceptance | Complete authorized synthetic journey and adversarial two-user/two-matter paths | UI, direct API, search, job, download and export tests; revoke access after queueing and before result publication; record AI-blocked checks separately |

Basic fact sheet, matter templates/dashboard, client rooms and ethical walls have Phase 4 P1 allocations. Select them explicitly. Basic factual context is not an automatically maintained litigation fact graph; authorized shared rooms are not a complete guest self-service product. External ethical-wall-provider synchronization is a separate integration extension. If client sharing is selected, its access and wall acceptance is required before exposure.

**Owners:** API/domain and web engineering; database/access reviewer; product workflow reviewer. **Exit:** the selected matter-to-source-to-draft/export journey works without context loss; unauthorized retrieval and writes are denied, including background and download paths. The approved bounded live AI evaluation passed its selected synthetic cases. Later AI work packages require evaluation for their own use cases.

## Phase 5 — Evidence-backed Canadian legal work

**Entry:** accepted Phase 4 boundaries, permitted source-access decisions and model evaluation configuration. Plan the legal evaluation rubric before implementation.

| Increment | Deliverable | Exit evidence |
| --- | --- | --- |
| [5A — Policy before sends](NorthWrit-Phase-5A-Shield-Plan.md) | Shield routing hooks, permitted providers/tools, audit and selected data handling/region requirements | Venkata approved the bounded, synthetic Matter Chat workflow on December 9. All six required checks passed on the Phase 5A merge. Broader controls require their own evidence. |
| [5B — Canadian research](NorthWrit-Phase-5B-Canadian-Research-Plan.md) | Permitted source adapters, Bearings, filters/provenance and research memo schema | Bounded Ontario pilot accepted on December 12, 2026. The connected workflow passed and Venkata approved the saved memo and citations. |
| [5C — CiteCheck and evidence continuity](NorthWrit-Phase-5C-CiteCheck-Plan.md) | Four claim-support states, exact passage/version references and stale-evidence handling | Bounded Ontario and contract workflow cases verified, including source changes during saves and research as-of-date successors. Independent legal calibration remains open. |
| [5D — Review Grid and Contract Intelligence](NorthWrit-Phase-5D-Contract-Review-Plan.md) | Selected cited extraction, precedents, playbook checks, proposed redlines and output comparison | The DR02–DR04 notice-clause pilot passed production Chromium verification and received product acceptance. Legal acceptance remains open. Review Grid and drafting from precedent are pending selection. [Sign-off record](NorthWrit-Phase-5-Closeout.md#sign-off-record) |
| [5E — Folio approval](NorthWrit-Phase-5E-Folio-Approval-Plan.md) | Folio review and DOCX export bound to exact output and evidence versions | Contract notice review, approval invalidation, and approved DOCX export passed connected verification. Phase 5F owns product and legal acceptance. |
| [5F — Legal acceptance](NorthWrit-Phase-5F-Acceptance-Review.md) | Score a cited Canadian research memo and a separate reviewed contract export | Both bounded technical journeys passed on the same candidate. Product acceptance is recorded. Legal dispositions and independent CiteCheck labels are pending. [Closeout checklist](NorthWrit-Phase-5-Closeout.md) |

### Phase 5 acceptance register

The 17 P0 rows form the baseline. Product selected DR02–DR04 for the 5D notice-clause pilot. RV03, DR01 and other optional rows require explicit selection. Role owners below are proposed. Record a named owner and reviewer for each selected row before formal acceptance. [Pilot scope](NorthWrit-Phase-2A-Pilot-Scope.md)

| ID | Requirement | Pilot decision | Increment | Evidence owner | Acceptance evidence |
| --- | --- | --- | --- | --- | --- |
| RS01 | Answer Engine | P0 · Baseline | 5B | Research | Answer an in-scope legal question from permitted sources and document gaps. |
| RS02 | Bearings | P0 · Baseline | 5B | Legal | Apply the selected jurisdiction and research scope to a synthetic question. |
| RS03 | Source Filters | P0 · Baseline | 5B | Research | Court, jurisdiction and date filters exclude an out-of-scope record. |
| RS04 | Source Labels and Synthesis | P0 · Baseline | 5B | Legal | Trace each synthesized proposition to a labelled source and jurisdiction. |
| RS05 | CiteCheck | P0 · Baseline | 5C | Legal | Score the four claim-support states against reviewer-labelled passages. |
| RS06 | Research Memo | P0 · Baseline | 5B | Legal | Open the passages cited in a saved memo and inspect its scope and limitations. |
| RS07 | Deep Research | P1 · Unselected | 5B | Research | If selected, trace a multi-step research run through its source and usage limits. |
| RV03 | Review Grid | P1 · Proposed | 5D | Document engineering | Open the exact supporting passage from each scored grid cell. |
| RV04 | OCR and Email Ingestion | P1 · Unselected | 5D | Document engineering | Identify missing OCR pages and preserve email attachment provenance. |
| RV05 | Auto-Sort | P1 · Unselected | 5D | Document engineering | Check assigned categories and record a manual correction. |
| RV06 | Precedent Bank | P1 · Unselected | 5D | Knowledge owner | Retrieve an authorized precedent version and deny an inaccessible one. |
| DR01 | Draft from Precedent | P1 · Proposed | 5D | Legal | Trace generated draft language to the approved precedent revision. |
| DR02 | Playbooks | P1 · Selected | 5D | Legal | Snapshot the selected playbook rule and resolve its 45-day ceiling. |
| DR03 | Playbook Check and Redline | P1 · Selected | 5D | Legal | Verify the reviewer-designated amendment and propose a lawyer-reviewable edit. |
| DR04 | Redline Report | P1 · Selected | 5D | Legal | Compare report findings with the proposed edits and source versions. |
| MT03 | Privacy Setting | P0 · Baseline | 5A | Product and security | Change Matter privacy and test effective access across UI, API and jobs. |
| SO03 | Review States | P0 · Baseline | 5E | Domain engineering | Finalize an approved revision and reject an export racing with invalidation. |
| SO06 | Export (PDF, Excel, branding) | P1 · Unselected | 5E | Document engineering | Verify approved revision, content and branding in each selected export format. |
| SO09 | Timelines | P1 · Unselected | 5D | Legal | Open a cited event and correct an ambiguous or conflicting date. |
| CN01 | Provider Adapters | P0 · Baseline | 5A | API engineering | Observe the selected adapter and reject an unauthorized destination on retry. |
| SH01 | Processing Policy | P0 · Baseline | 5A | Security | Reject mixed eligible and ineligible document versions before inference. |
| SH02 | Model Gateway | P0 · Baseline | 5A | API engineering | Trace model dispatch and retries through the approved gateway. |
| SH03 | Shield Log | P0 · Baseline | 5A | Security | Correlate decisions and outcomes and deny unauthorized log access. |
| SH04 | Outbound Boundary | P0 · Baseline | 5A | Security | Observe zero disallowed sends across API, worker and model processes. |
| SH06 | Smart Routing | P1 · Unselected | 5A | API engineering | Exercise selected routing rules and reject a forbidden fallback. |
| SH07 | Redact and Restore | P1 · Unselected | 5A | Security | Inspect outbound redaction and verify only authorized restoration. |
| SA02 | Encryption | P0 · Baseline | 5A | Operations | Inspect transport and at-rest encryption for selected stores and backups. |
| SA04 | No Training | P0 · Baseline | 5A | Operations and legal | Verify data flow, runtime configuration and applicable processor terms for each permitted route. |
| SA05 | Retention and Deletion | P0 · Baseline | 5A | Operations | Exercise deletion and document retention and expiry across indexes, logs and backups. |
| SA09 | Audit Trail | P0 · Baseline | 5A | Security | Trace actor, action and revision across processing, review and export and verify access restrictions. |
| SA12 | Canadian Residency | P1 · Conditional | 5A | Operations | If Canadian residency is required, verify regions for processing, storage, backups and subprocessors. |

### Evaluation decisions and Phase 5 exit

**5B source access.** Venkata approved selected Ontario Electronic Commerce Act provisions for the first versioned collection on December 11, 2026. The December 12 e-Laws capture covers May 15, 2020 through November 27, 2026. The bounded Matter pilot verified the in-scope memo, coverage gaps, and exact citations with the required reproduction notices. Venkata approved the revised, saved memo on December 12. A separate external adapter requires an approved destination. [Source decision and verification plan](NorthWrit-Phase-5B-Canadian-Research-Plan.md)

**5C scoring.** Legal reviewers freeze claim-support labels and numeric thresholds before live scoring. For automated assessment, report false Verified results among all Verified results and recall among all reviewer-labelled supported claims. A zero denominator leaves the metric unevaluable. Score access, digest, supersession and revision behavior separately through the reviewer-led workflow. [CiteCheck plan](NorthWrit-Phase-5C-CiteCheck-Plan.md#test-and-review) · [Evidence contract](NorthWrit-Phase-2C-Experience-AI-Evidence-Contracts.md)

**5D and 5E boundaries.** The notice-clause pilot records proposed wording and a draft report. In 5E an authorized reviewer approves an exact work-product revision and exports it. Test an unrelated upload that preserves approval, a dependency change during finalization that blocks export, and access revocation. Phase 6 owns the separate recipient, destination and payload checkpoint for external delivery.

**5F sign-off.** Score two journeys on the candidate revision. For Canadian research, go from a scoped question through filtered sources to a cited memo and verify the passage behind each scored claim. For contract review, follow the agreement and amendment through the approved playbook, human review and export of the exact approved revision. Record source versions, reviewer, expected and observed results, case-level timing, unresolved limits and disposition for each journey. The proposed 30-second target in 5A applies to its bounded term lookup.

**Library → Knowledge** starts in Phase 5 with source selection for legal work. Users select authorized matter documents, approved precedents and playbooks, and permitted legal sources. Outputs retain exact versions and passages so reviewers can open the evidence and identify when it changes. Phase 6 adds governed firm-wide collections and Firm Packs.

Use reusable legal workflow content here; installable Firm Packs and their distribution/governance belong to Phase 6 CN03/CN06. Timeline SO09 is selected Phase 5 work if included in pilot scope; a full Facts & Timeline graph, negotiation intelligence or obligation-management product needs separate extension acceptance. Portfolio Compare RV07, Beacon RS08 and authority-treatment RS10 remain deferred under the existing disposition unless explicitly re-scoped.

Use the contract fixture in 5C–5F. A 47-day amendment supersedes the original 30-day term and exceeds the approved 45-day ceiling by two days. Require citations to the amendment and the playbook. Score missing evidence and clauses outside the playbook separately. Editing findings or changing source versions must reopen review.

### Contract Intake & Review evaluation fixture

Use a synthetic supplier agreement with a 30-day notice clause, an executed amendment that expressly replaces it with 47 days, and an approved playbook with a 45-day ceiling. Include a reference to an absent insurance schedule and an audit-right clause the playbook leaves to counsel. Record expected outcomes before running the evaluation.

| Case | Expected outcome |
| --- | --- |
| Operative notice term | Flag a two-day deviation. Cite the exact amendment passage and approved playbook version. |
| Absent schedule | Mark the evidence missing and identify the schedule the reviewer needs. |
| Playbook silent | Refer the audit-right clause for lawyer judgment. |
| Report or source changes after approval | Reopen review and deny export against the superseded approval. |
| Access changes before export | Deny a revoked editor and keep the report and sources inaccessible to an unrelated user. |
| Approved export | Compare the exported contents and revision identity against the exact revision the lawyer approved. |

Collect correctness, evidence support, denied access outcomes, and elapsed time per case. The named legal and operations reviewers set the pilot thresholds before scoring live runs. Keep the approved-export workflow as the proposed baseline. [Pilot scope](NorthWrit-Phase-2A-Pilot-Scope.md)

**Owners:** research/document/domain engineering, legal evaluators and policy/security reviewers. **Exit:** source-grounded outputs, meaningful citation states, enforceable routing and durable approval pass the selected rubric. Data residency and no-training claims require deployment/provider evidence, not only code settings.

## Phase 6 — Governed Agents and integrations (in progress)

The [Phase 6 implementation plan](NorthWrit-Phase-6-Implementation-Plan.md) maps all 23 allocations and defines a preparatory runtime comparison (6.0). Contract Intake & Review is the first demonstration. Require separate end-to-end Research-to-Memo evidence for P0 AG01 before closing the shared 6A–6B work.

The proposed Master Agent coordinates specialist agents and reusable Skills within one matter-scoped run. The design defines the workflow catalog, external delegation and pilot acceptance scenario. [Agent and workflow design](../05-design/NorthWrit-Agent-Workflows.md)

Confirm evidence, policy and approval boundaries for the selected work. Phase 6A uses an isolated destination. Verify API access and credential ownership before testing each selected 6C integration.

| Increment | Deliverable | Exit evidence |
| --- | --- | --- |
| 6A — Run contract | Scoped runs, versioned inputs, history, partial results, checkpoints, cancellation, budgets and durable action receipts | Require exact-payload AG03 approval, crash and replay tests against a controlled destination, memory isolation and hostile-input tests regardless of connector selection. |
| 6B — Agents destination and guided builder | My Agents, Build Agent, Skills, Runs and Approvals. Include bounded specialist, starter, versioning and team demonstrations. | Verify the contract and live Research-to-Memo journeys, one shared run per task and every [Studio and workspace acceptance criterion](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance). |
| 6C — Connected Agents and integrations | Evaluate each external agent or document connector selected in Phase 2. Check separate [LexHub](../05-design/NorthWrit-LexHub.md) listings for each selected capability. Users authorize private accounts in **Settings → Connectors**. Administrators restrict tools in the proposed **Settings → Plugins**. | Audit outbound inputs and returned results under the firm's data policy. Recheck matter and tool permissions when queued work runs. Require explicit approval for the exact payload before external writes or sending work externally. Verify authorized, denied, expired and revoked cases. |
| 6D — Firm Knowledge, Packs, Word and enterprise scope | Add governed firm-wide knowledge collections, selected Firm Packs, prompt/agent library and Word work. Select SSO/SCIM or enterprise APIs according to pilot scope. | Verify access and exact evidence for shared knowledge, installation/update/revocation for selected Packs, and real Office-host behavior. |
| 6E — Conditional automation | Schedules, triggers, intake/triage, deadlines and self-service only for included IDs | Schedule identity/time zone/owner changes, authorization at execution, duplicate prevention, escalation and action approval |

**Phase 6 delivery order**

1. In 6A, establish one run identity and a traceable handoff from Assistant’s Master Agent. Exercise cancellation, resumption and permission checks using the same run opened from the matter.
2. In 6B, establish shared resource identities and versioned starter assignments before exposing private discovery. Deliver Contract Intake & Review with Evidence Review, Contract Review and Work Product Drafting. The Master Agent can cover Intake & Planning. Run AG01 with live inference over the admitted Ontario collection, claim-level citations, an editable Folio and source-outage recovery. Record the exact Skill, definition and Knowledge versions used in each handoff. Require the bounded AS05, AG04, AG05, AG09 and AG10 engineering demonstrations. Track broader research coverage and firm enablement separately.
3. In 6C, test each selected extension separately. External delegation covers a bounded request. External filing uses a scoped plugin and document connector. Recheck permissions before disclosure and before writing. Bind approval to the payload and destination, and reconcile a lost acknowledgement before retrying.
4. In 6D–6E, extend to selected firm collections, Packs and Routines. Confirm that a trigger and a manual start use the same versioned workflow and current permissions. Select subsequent presets from the seven candidates using pilot evidence. [Workflow catalog](../05-design/NorthWrit-Agent-Workflows.md#proposed-workflow-catalog)

The proposed pilot workflow is **Contract Intake & Review**. A lawyer runs the prebuilt workflow against a matter agreement and the firm's approved playbook. The agent produces a cited exception report and waits for approval before export. For the optional filing extension, verify that retries cannot file a duplicate, access revocation blocks a queued action, and edits to the approved payload require new approval.

Expose Agents and LexHub sections as their workflows pass the [delivery checks](NorthWrit-Phase-6-Implementation-Plan.md#lexhub-delivery-checks). Keep the visual drag-and-drop builder and a public plugin marketplace conditional on post-pilot demand. Define and test the selected pilot approval policy before enabling integrations. The [navigation design](../05-design/NorthWrit-Feature-Navigation.md) records where users find these tools.

Execution, integration and client engineers own delivery with security and operations review. Require 6A and 6B evidence, the agreed evaluation metrics and authorization, revocation, approval, audit and recovery checks for each selected extension. Report unresolved legal evaluations and outstanding starter agents explicitly. Rich intake, guest portals and additional DMS adapters require separate selection.

## Phase 7 — Pilot validation and release preparation (planned)

**Entry:** all selected Phase 4–6 gates accepted, requirement traceability complete, pilot capacity/client/deployment profile agreed.

| Increment | Deliverable | Exit evidence |
| --- | --- | --- |
| 7A — Consolidated regression | End-to-end matter/research/review/draft/approval/export/agent journeys | Bench QA01, negative cases and source/model quality results on fixed versioned fixtures |
| 7B — Operations and resilience | Performance baseline, budgets, retries, backup/restore, upgrade/rollback and incident/monitoring procedures | Measured numerical targets and recovery drills; fresh/upgrade schema checks were already required before Phase 4 migration acceptance |
| 7C — Client/accessibility/security | Windows browser acceptance deferred from Phase 4, web browser matrix, keyboard and contrast checks, and Word host or Windows installer checks for selected clients | Real client evidence; threat/access/data-handling tests; no unresolved critical security/data-loss issue |
| 7D — Release dossier | Pilot scope, excluded features, support owners, processor/region decisions, user/admin guides and release/rollback instructions | Product/legal and security/operations acceptance with known limitations and evidence links |

For 7A–7D, run the selected Contract Intake & Review pilot through its normal user interfaces with a lawyer and a reviewer. Record whether they can trace and correct a finding, approve the revised output and verify its exported contents. For selected filing integrations, recover the receipt after a retry and record the duplicate-write count. Capture denied access, elapsed time and reviewer decisions alongside the legal-quality results.

Preparing a release does not authorize publishing it. Deployment, application distribution, public URLs and production database changes need the separately agreed release action and target. Certification or contractual assurances cannot be inferred from passing CI.

**Owners:** workflow QA, release/operations, client engineering and product/legal/security approvers. **Exit:** selected pilot journeys and operating commitments accepted; no unresolved critical defect; release dossier is reviewable before any deployment decision.

## Conditional post-pilot proposals — Phases 8–11

These numbers are planning labels for the previously discussed future direction. They are not an approved extension of the active Phases 1/2/3/4/5/6/7 roadmap. Pilot feedback and product decisions may reorder or remove them.

| Proposed phase | Candidate scope | Entry / exit decision |
| --- | --- | --- |
| 8 — Pilot learning | Adoption/quality/support feedback, usability improvements and highest-value deferred requirements | Needs authorized pilot evidence; choose measurable user problems and demonstrate improvement |
| 9 — Commercial readiness | Firm onboarding, seats/billing integrations, support and service commitments | Needs validated product demand, operations ownership and legal/commercial terms; no billing platform assumed |
| 10 — Product expansion | Selected native mobile/Outlook, Beacon, advanced facts/chronologies, portfolio intelligence, guest requests or specialist integrations | Requires source/integration rights, customer demand and a separate feature acceptance plan; this list is not a blanket commitment |
| 11 — Scale and assurance | Capacity/concurrency, independent worker scaling, enterprise administration and justified assurance programs | Requires measured load or ownership pressure; record architectural decisions before service/repository extraction; no automatic certification promise |

## Work-package definition of done

Each increment records requirement IDs, selected scope, owner/reviewer, evidence links, migrations/contracts/configuration changes, positive/negative tests, legal-model evaluation when applicable, failure/rollback evidence and unresolved limits. A “complete” label applies to this evidence, not to a tab name or component render. Builds/types/lint and relevant regression checks use existing root commands; broaden tests for changed boundaries, not for cosmetic repetition.

## Next implementation package to prepare

The [6.0 experiment](NorthWrit-Phase-6-Runtime-Evaluation.md) supports using the existing PostgreSQL runner. The [first research run](NorthWrit-Phase-6A-Research-Runs.md) covers an internal save. The [AG03 exercise](NorthWrit-Phase-6A-Filing.md) covers a separate approval and recovery with the real worker and an isolated receipt ledger. The [contract notice workflow](NorthWrit-Phase-6A-Contract-Review.md) covers resumable private preparation and a separate save for Folio review. Assistant can route a confirmed notice check to the pinned drafting Skill. The [private suggestion pilot](NorthWrit-Phase-6A-Assistant-Routing.md) covers live cancellation and two fixed destinations. The [memory pilot](NorthWrit-Phase-6A-Agent-Memory.md) limits context to a selected line per suggestion. The [AG01 pilot](NorthWrit-Phase-6B-Live-Research-Memo.md) supports live drafting and approval for one synthetic Ontario email scenario in Research. The [Agents workspace and Folio handoff](NorthWrit-Phase-6B-Memo-Workspace.md) let the reviewer resume that run and create an independent draft from its approved result. Verify retention, restore and isolation for other agent workflows before expanding routing. Confirm owners and evaluation limits for the selected workloads. [Phase 6 implementation plan](NorthWrit-Phase-6-Implementation-Plan.md)

## Allocation reconciliation: all 105 requirements

This preserves the current disposition, not a new acceptance claim. Phase 7 validation applies to every selected feature, even though only QA01 is allocated directly to Phase 7. Deferred requirements are not silently promoted into proposed Phases 8–11.

| Allocation | P0 | P1 | P2 | Total | Requirement IDs |
| --- | ---: | ---: | ---: | ---: | --- |
| 4 | 17 | 6 | 0 | 23 | AS01, AS02, AS03, RV01, RV02, MT01, MT02, MT04, MT05, MT06, MT07, SO01, SO02, SO04, SO05, SA01, SA03, SA06, SA07, SA08, SA11, CU01, CU03 |
| 5 | 17 | 14 | 0 | 31 | RS01, RS02, RS03, RS04, RS05, RS06, RS07, RV03, RV04, RV05, RV06, DR01, DR02, DR03, DR04, MT03, SO03, SO06, SO09, CN01, SH01, SH02, SH03, SH04, SH06, SH07, SA02, SA04, SA05, SA09, SA12 |
| 6 | 3 | 13 | 7 | 23 | AS04, AS05, AS06, DR05, AG01, AG02, AG03, AG04, AG05, AG06, AG07, AG08, AG09, AG10, AG12, AG13, CN02, CN03, CN04, CN05, CN06, SA10, CU04 |
| 7 | 1 | 0 | 0 | 1 | QA01 |
| After pilot | 0 | 6 | 21 | 27 | AS07, RS08, RS09, RS10, RS11, RV07, DR06, DR07, MT08, SO07, SO08, SO10, SO11, SO12, AG11, AG14, CN07, CN08, SH05, SH08, SA13, SA14, SA15, CU02, CU05, CU06, CU07 |
| **Total** | **38** | **39** | **28** | **105** | All original IDs retained |
