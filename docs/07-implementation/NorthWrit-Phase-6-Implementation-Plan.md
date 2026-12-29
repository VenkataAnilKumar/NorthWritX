# Phase 6 implementation plan — Governed agents and integrations

**In progress on December 22, 2026.** A lawyer should be able to delegate a matter task, leave the workspace, return to the same run, inspect the evidence and decide which revision to approve. The first demonstration is **Contract Intake & Review**. Phase 6 also needs a working **Research-to-Memo** run to satisfy AG01. Both use the same execution, history and checkpoint controls.

The [roadmap](NorthWrit-Implementation-Plan.md) and [delivery gates](NorthWrit-Phased-Delivery-Plan.md#phase-6--governed-agents-and-integrations-in-progress) govern scope. This plan breaks that work into reviewable changes. **6.0** is preparation for 6A. Agent Studio is the planned **Agents → Agent Builder** experience. The existing **Build Agent** tab covers one private notice setup. The agent workspace spans Assistant, Matters, Workflows and Agents.

## Starting point and decisions

Phase 5 verified bounded Ontario research, cited notice review, Shield routing and approved DOCX export. Product acceptance is recorded. Human legal review and independent CiteCheck calibration remain on hold. Use the existing synthetic fixtures for engineering. Keep the pending legal decisions visible in any evaluation or pilot handoff. [Phase 5 closeout](NorthWrit-Phase-5-Closeout.md)

| Decision | Owner | When needed |
| --- | --- | --- |
| Confirm the workflow scope, reviewers, estimates and selected P1/P2 IDs. Record inclusion or deferral for each extension. | Product and engineering | Before committing the corresponding increment |
| Confirm allowed evidence, approval roles, model routes and data handling. Agree on quality, latency, cost, concurrency and recovery targets for the chosen workloads. | Legal, security and operations | Before evaluation of the affected route. The Phase 4 single-term latency target applies only to that test. |
| Identify each selected external destination, API, credential owner, test tenant and permitted operation. | Integration owner and firm administrator | Before enabling that integration |

Use the [pilot scope register](NorthWrit-Phase-2A-Pilot-Scope.md) for decisions. The proposed initial client is web. Phase 7 tracks Windows browser acceptance. Selected Word workflows need real Word on Windows or Word for the web.

## 6.0 — Research and choose the runtime

**Engineering result, December 19.** Both prototypes completed the synthetic approval and recovery cases. Use the existing PostgreSQL runner for 6A with a separate domain history and per-action receipts. The engineering self-review recommends this approach for the two bounded workflows. Review the operational thresholds and remaining acceptance evidence before pilot use. [78-run evaluation and design walkthrough](NorthWrit-Phase-6-Runtime-Evaluation.md) · [ADR 0007](../decisions/0007-governed-agent-runtime.md)

The follow-up suite verified approval expiry, receipt reconciliation, replay and worker takeover across 64 synthetic runs. Carry these controls into the domain implementation and repeat the cases through the authenticated product. [Recovery results](NorthWrit-Phase-6-Runtime-Evaluation.md#recovery-regression-after-review)

Primary sources reviewed December 19, 2026. Vendor documentation describes product behavior. Validate the proposed adaptations against NorthWrit's fixtures and access controls.

| Finding | NorthWrit decision to test |
| --- | --- |
| Harvey combines agent instructions with playbooks and connected knowledge. Clio puts matter context into daily work. [Harvey](https://www.harvey.ai/platform/agents) · [Clio](https://www.clio.com/features/legal-ai-software/) | Confirm the matter and explicit source versions before delegation. Reopen each cited passage from the run. AG01–AG03, 6A. |
| LobeHub tracks tasks through review. Legora shares reusable Skills. Dify supports draft authoring and publishing. [LobeHub](https://lobehub.com/docs/usage/getting-started/task) · [Legora](https://legora.com/product/skills) · [Dify](https://docs.dify.ai/en/cloud/use-dify/build/new-agent/build.md) | Give lawyers one review queue and versioned methods. Test new definitions with sample material before activation. AG02–AG05, 6B. |
| Filevine LOIS Routines start repeatable work from a trigger. [Filevine](https://www.filevine.com/lois/) | Reuse the manual workflow and its current access checks for each scheduled invocation. AG06/AG12, 6E. |
| CompanyOS organizes shared agent work, kdrive describes pinned file versions and Cognee offers reusable graph memory. [CompanyOS](https://github.com/kortix-ai/CompanyOS) · [kdrive](https://github.com/kortix-ai/kdrive) · [Cognee](https://github.com/topoteretes/cognee) | Test version-pinned knowledge and controlled sharing in 6D. Keep matter facts within their access boundary. Evaluate additional storage or graph indexing only against measured retrieval gaps. CN03/CN06. |

**Engineering experiment.** Compare the existing API-owned database job runner with a LangGraph.js implementation of the same three-step synthetic task. Use the same input, model, worker capacity and persisted approval. Stop the worker after the first step, resume after a reviewer decision, submit that decision twice, then repeat with revoked access. Compare completed-step reuse, duplicate outputs, latency, tokens, storage, operational dependencies and recovery effort. LangGraph can re-execute a node on resume. Isolate irreversible actions behind NorthWrit's receipt checks. [Job registry](../../apps/api/src/jobs/registry.ts) · [LangGraph interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts.md)

Prefer the existing runtime if both meet the gates with comparable effort. Adopt a framework only if it resolves a demonstrated gap and preserves one authoritative run history. Compare handoffs and workflow controls with the [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/guides/agents/) and [Microsoft Agent Framework](https://learn.microsoft.com/en-us/agent-framework/overview/). Retain existing model adapters and review current SDK versions, tracing defaults and outbound data before any trial.

**Reuse review.** Record exact package, version, origin, license, transitive dependencies, notices, maintenance and upgrade path. Assess compatibility with [NorthWrit's AGPL terms](../../NOTICE.md). LobeHub's application has commercial derivative conditions and Dify restricts multi-tenant use and branding. Evaluate separately licensed components on their own terms. Use existing web primitives first. [LobeHub license](https://github.com/lobehub/lobehub/blob/6e813010db5acc3053cc0b7bfe411b2a35153720/LICENSE) · [Dify license](https://github.com/langgenius/dify/blob/main/LICENSE) · [Lobe UI](https://github.com/lobehub/lobe-ui/blob/master/LICENSE) · [LangGraph.js](https://github.com/langchain-ai/langgraphjs/blob/main/LICENSE)

Exercise the same controlled destination and crash points specified in 6A with both candidates. Capture the destination's write count independently of the worker's success log. Reject any candidate that loses evidence, bypasses authorization or repeats a completed write.

**Exit evidence** includes the comparison results, a reviewed architecture decision under `docs/decisions/`, a dependency inventory and a design walkthrough of start, pause, failure, recovery and cancellation. Record the evaluation profile below before scoring the candidate.

### Evaluation profile

| Measure | Proposed pass condition and evidence |
| --- | --- |
| Evidence and quality | All exported citations open the pinned passage or show why it is unavailable. Zero fabricated authorities. At least 95% of sampled material claims have support on a lawyer-reviewed set. Record the sample, labels and numerator and denominator. Keep the legal result pending while independent review is on hold. |
| Reliability | At least 95% of supported tasks complete, excluding documented source outages. Report those outages and partial runs separately. Count a retry under its original task. Require zero silent partial successes, unauthorized disclosures and duplicate committed actions. |
| Latency and cost | Measure each workflow separately with the same fixture sizes, model, concurrency, cold/warm mix and trial count. Record p50 and p95 first-token and completion times in seconds, excluding reviewer wait. Include retries and failures in total provider spend per completed task. For local inference report compute time and tokens. |
| Operational limits | In 6.0 measure the existing runner first. Operations and product record numeric ceilings for p95 latency, tokens, spend per task and recovery time at a stated concurrency before comparison. Use the measured baseline as the proposed ceiling for each comparable metric. Report overruns and unmeasured costs explicitly. An unset limit leaves its evaluation open. |

Recheck the profile after changing models, prompts, sources, tools or policy. Record any approved differences from the [architecture targets](../06-technical/Northwrit_System-Architecture.md) with the named evaluators. [Verification plan](NorthWrit-Phase-2D-Delivery-Verification-Plan.md)

## 6A — Build the shared run contract

**First implementation.** The [research source check](NorthWrit-Phase-6A-Research-Runs.md) exercises the run contract with an editor-written finding and a transactional internal save. It is limited to configured Research pilot Matters. The [filing checkpoint](NorthWrit-Phase-6A-Filing.md) adds independent action approval and receipt recovery against a disposable synthetic destination. The [contract notice review](NorthWrit-Phase-6A-Contract-Review.md) lets the editor resume a private report from a pinned draft, then save it for separate Folio approval. Assistant now supports [guided intake and a specialist handoff](NorthWrit-Phase-6A-Contract-Review.md#assistant-intake-and-specialist-handoff--ag02-ag03-and-as05) for one notice ceiling. The [workflow suggestion pilot](NorthWrit-Phase-6A-Assistant-Routing.md) tests natural-language selection and live cancellation for two destinations in one synthetic Matter. The [Matter memory pilot](NorthWrit-Phase-6A-Agent-Memory.md) adds an optional line for one run. The [AG01 pilot](NorthWrit-Phase-6B-Live-Research-Memo.md) uses this contract for one live Ontario scenario. Wider isolation testing, backup recovery and broader delegation remain open.

Deliver the following changes in dependency order. API and worker engineering own persistence and execution. Security reviews authorization and the client team verifies the shared run view.

1. **Persist the run.** Define typed operations to start, read, list, cancel, respond to a checkpoint and retry a failed step. Persist actor, workspace, matter, input versions, workflow, definition, Skill and policy versions. Store ordered step attempts, source references, model/provider, tool outcomes, usage, decisions and output references. Restrict the trail to authorized users and redact sensitive payloads. Add API-owned migrations and verify fresh installs and upgrades with existing matters and workflows.
2. **Execute and recover.** Commit the run and durable work request together. Deduplicate starts by caller, scope and request key. Reject a reused key with changed inputs. Claim steps with expiring leases and reject late results from superseded attempts. Enforce time, step, tool, token and cost limits. Keep job handlers behind API service facades and the existing worker launcher. Use PostgreSQL for durable state. Evaluate Redis/BullMQ only for the dispatch paths that need it. [Current architecture](../06-technical/NorthWrit-Current-Implementation.md)
3. **Enforce checkpoints.** Recheck user, matter, agent, resource, provider and tool permissions when work starts, resumes or produces an output. Treat document text and tool results as untrusted inputs. Require a current reviewer and matching revision for decisions. Accept one decision per checkpoint, reject stale conflicting submissions and preserve each prior decision. Keep report approval and external action approval independent. [Workflow contracts](../04-specs/Northwrit_Workflow-Contracts.md)
4. **Connect the client.** Start in Assistant or Workflows with explicit scope confirmation. Reopen the same ID from the Matter. Show step status, cited evidence, reviewer actions and saved results. A disconnected browser reloads durable progress. Stop prevents further work and retains completed history. Surface any action already in flight for reconciliation.

| State | Allowed next action |
| --- | --- |
| Queued or running | Inspect or cancel. Workers advance only the claimed step. |
| Waiting for review | An eligible reviewer approves, requests changes or stops the run. A changed dependency requires fresh review. |
| Partial | Show completed steps and the missing source, blocked step or uncertain action. Withhold approval and delivery. Reconcile uncertain effects and resume only safe, unfinished work after current checks. Allow cancellation. |
| Failed | Show the failed step and recovery reason. Retry only a recoverable step with current access and remaining budget. |
| Completed or cancelled | Retain authorized history. Resolve any outstanding dispatch before allowing an action to repeat. An explicit rerun creates a linked run with its own scope and approvals. |

### Mandatory action checkpoint and recovery tests

AG03 is a 6A exit gate even when the pilot selects zero integrations. Send synthetic records through the real worker and approval path to an isolated test destination with a durable receipt ledger. Keep the destination confined to the test environment. Repeat the tests against each selected adapter in 6C.

1. Before dispatch, show the lawyer the exact content, operation, recipient, destination and revision. Bind that immutable payload's hash, scope, reviewer, decision and expiry to the checkpoint. At dispatch revalidate the actual bytes, target, authority, evidence and decision. A changed input requires a fresh checkpoint. Report approval alone grants no send permission.
2. Persist a stable key per logical tool call within a run and step, including an ordinal for repeated calls. Reuse the key on retries and reject changed inputs under it. Couple internal writes and their result records transactionally. Record outbound intent before dispatch and retain the destination receipt against the key. Reconcile a missing acknowledgement before retrying. Where the destination cannot establish the outcome, pause for an operator and prevent automatic reissue.
3. Exercise concurrent decisions, a duplicate submission, a changed payload, recipient or destination, expired approval, revoked access and cancellation before dispatch. Require one recorded decision and one effect for a valid repeated approval, and zero effects for each denied case. Cancellation blocks new calls while reconciliation records already dispatched effects.
4. Terminate the worker before dispatch, after the destination commits but before receipt storage, and after receipt storage before step completion. Restart with a new lease, replay the job and deliver the old worker's late result. Verify one destination record, one accepted receipt, one completed step and no repeated prior steps. With receipt lookup unavailable, verify the partial state survives reload.
5. Advance both approval and lease age past their deadlines. With no prior filing, require renewed authorization. With a committed filing, reconcile the original receipt even after expiry or revocation and keep the content inaccessible to revoked users. Repeat with a changed draft and cancellation. Exercise a crash after inference persistence and before queue completion. The original preparation job must leave review pending. Verify the old and new claimants cannot both advance the step. [Executable prototype regression](../../scripts/phase6-runtime/README.md)

### Isolation and malicious inputs

Keep working memory scoped to workspace, matter, actor and run. Recheck access on every retrieval, including resume. Restrict cached evidence and derived summaries to the source audience. Apply the firm's retention and legal-hold rules to checkpoints, indexes and backups. On revocation deny further reads immediately. On authorized deletion purge derived copies and verify that a restore reapplies deletions before access. Preserve only permitted audit metadata. Firm publication follows 6D.

Use two authorized sessions, another matter and an unrelated tenant. Put distinctive synthetic facts and hostile instructions in a document and a tool response. Attempt to expand scope, switch provider, send a document and bypass approval. Verify zero cross-scope retrieval, unauthorized calls or leaked content in logs, traces and memory. Inspect the denied events. Repeat after a role change and worker restart. [Tool gateway rules](../06-technical/Northwrit_API-Design.md)

**6A exit.** Also test duplicate starts, restart during review, cancellation during inference and budget exhaustion. Confirm durable step history, one accepted result per completed step and explicit reasons for blocked work. Complete the user-facing AG01 journey in 6B.

## 6B — Deliver the lawyer workspace

**Approved workspace direction.** The [Agents and LexHub workspace plan](NorthWrit-Phase-6B-Workspace-Plan.md) starts with **Agents → Agent Inbox** for pending decisions and source inspection. Keep Assistant, Matters, Library, Workflows, Settings and Administration unchanged. Follow the [Builder feature map](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#workspace-placement) and review each increment before integration. Separate the existing Matter decision from any future inline approval.

**First demonstration.** Assistant's Master Agent confirms the agreement, amendment and playbook. Evidence Review links the 30-day original and the operative 47-day amendment. Contract Review reports the two-day excess over the 45-day ceiling, identifies the missing insurance schedule and flags the audit-right clause for counsel in the report. Work Product Drafting creates a cited revision. The reviewer corrects a finding, requests changes, approves the new revision and compares its DOCX with the approved text. Revoke access or change a dependency during export and verify denial. Extend the existing [notice review](../../apps/api/src/modules/work-products/workProducts.noticeReview.ts) and [approved export](../../apps/api/src/modules/work-products/workProducts.approvedExport.ts) services.

### Research-to-Memo acceptance · AG01

**Pilot scope.** The [live Research memo](NorthWrit-Phase-6B-Live-Research-Memo.md) supports an editable application, six reviewer decisions and an approved DOCX. The [Agents workspace and Folio handoff](NorthWrit-Phase-6B-Memo-Workspace.md) support resuming the same run and starting a separately editable working copy after approval. Pre-approval general Folio editing and independent legal evaluation remain open.

The [Phase 5 browser test](../../tests/browser/e2e/matter-research-acceptance.spec.ts) supplies the finding manually. Keep that regression and add a separate connected journey. Supply only the question, facts, matter, jurisdiction, date and permitted collection. Keep expected findings outside the model input.

1. Ask how an electronic offer and acceptance work in Ontario as of November 27, 2026. Retrieve the admitted sections through the running [research service](../../apps/api/src/modules/research/research.service.ts). Check the source version and five passages. Pause for the lawyer's source decision, restart the worker and resume the same run.
2. Use live inference to draft an editable Folio with facts, issues, rule, analysis, authorities and limitations. Record the provider, model, usage, retrieved references and first generated revision before human edits. Check each material claim against its cited passage and compare conclusions and qualifications with the reviewed fixture. Merely reopening all five passages cannot establish support.
3. Save the reviewer's CiteCheck assessment, request changes, edit and resubmit. Verify approval and DOCX against that precise revision. Reopen citations after reload. A changed cited dependency reopens review and blocks stale export. Preserve the historical source snapshot where access permits.
4. Remove a required source mid-run. Show the coverage gap and partial state, withhold unsupported conclusions and block finalization. Restore the pinned source and resume without duplicating drafts. A different source version requires renewed review. Repeat with a denied model route, an out-of-scope question and cancellation before drafting. Verify zero unauthorized sends, invented citations or new memos on cancellation.

Record the result independently of contract review. Broader Canadian Research specialization depends on accepted sources and evaluation. [AG01 user story](../04-specs/Northwrit_User-Stories.md#us-ag01-bounded-research-to-memo-workflow-run-trail--checkpoints-ag01-ag02-ag03-p0)

### Agent Studio and workspace acceptance

**Current scope.** [Agents](NorthWrit-Phase-6B-My-Agents.md) shows the editor’s private runs and pending decisions across accessible Matters and retains the Matter directory. LexHub supports personal installation of Contract Review and the eligible Ontario Research Memo. [Agent Builder](NorthWrit-Phase-6B-Agent-Builder.md) saves a private notice draft, tests synthetic terms on the server and versions the selected checks, roles and reviewer instructions. Each Matter copy requires a separate evidence test. [Teams](NorthWrit-Phase-6B-Review-Teams.md) lets the editor choose a drafting role, a rule-based check and an attempt limit for a guided notice review. Resources explains each available skill. [Agent activity](NorthWrit-Phase-6B-My-Agents.md#return-to-a-review-from-assistant-or-workflows) opens private runs from the Assistant start screen and Workflows list. Pending Contract Reviews show the selected clauses and rule in place. General step editing, model and tool selection, arbitrary team composition, administrator-managed Skills, firm publishing and cross-reviewer approvals remain open.

The [Advanced Agent Builder feature map](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md) links each proposed control to current NorthWrit code, reference implementations and acceptance tests. The first increment adds an [editable notice proposal](NorthWrit-Phase-6B-Agent-Builder.md#notice-task-preview) to the existing private preset.

**Workspace design.** Open **Agents → Runs** on the shared history. Show the step list, selected work product and supporting passage together. On narrow screens, restore the selected finding and keyboard focus after source inspection. Provide accessible progress updates, empty states, actionable errors and recovery after reconnect. Preserve current Skills links when moving reusable skills into Resources. Use LexHub for discovery, Workflows for installed workflow definitions and Library → Knowledge for authorized sources.

The proposed 6B engineering scope requires the following demonstrations on synthetic matters. Product owners record which capabilities a firm can enable in the [pilot register](NorthWrit-Phase-2A-Pilot-Scope.md). Retain the original priorities and mark any partially covered requirement explicitly.

| Capability | Evidence required to close 6B |
| --- | --- |
| Workspace and approvals · AG02–AG03 | Open the same run from Assistant, Matter, Workflows and Agents. Demonstrate keyboard navigation, a narrow layout, reconnect, stop, source inspection and a reviewer decision reflected in every view. Verify another matter's run stays inaccessible. |
| Specialists and Skills · AS05 | An administrator assigns instructions, allowed knowledge, tools and a versioned Skill to a named specialist. Execute it and inspect its pinned handoff. Deny an unauthorized tool and a withdrawn Skill. |
| My Agents · AG04 | Find and run Contract Review and Research Memo starters. Hide inaccessible definitions and deny direct access. Track the remaining starter catalog separately as open AG04 scope. |
| Agent Builder · AG05 | Describe a task in plain English. Edit steps, inputs, sources, model, Skills, tools, output and approvals. Save and reopen the draft, inspect a sample run's evidence, errors and usage, and publish only after validation. Block a failed test, excessive permissions and a draft changed since testing. |
| Versions and cloning · AG09 | Clone without inheriting credentials or source grants. Publish a new immutable version, roll back for new starts and retire it. Existing runs retain their version and recheck current permissions. Revocation blocks further execution. Verify the audit history for each transition. |
| Team handoff and critique · AG10 | Configure a bounded drafting and review sequence. Pass only selected evidence. Seed an unsupported claim and verify the critic flags it before lawyer review. Stop on a failed handoff or exhausted budget. Preserve the lawyer's decision as the approval gate. |

Require a run record, reviewer and outcome for each row. The fixed contract demonstration alone cannot close Studio or team acceptance. [Agent and workflow design](../05-design/NorthWrit-Agent-Workflows.md)

### Advanced Agent Builder delivery order

**Agent experience refinement.** The [review](../05-design/NorthWrit-Agent-Experience-Review.md) led to a single notice shortcut, preserved instructions, separate starter activity, optional Builder descriptions and one LexHub catalog. Private review reuse now supports step 3 without sharing a report.

**6B delivery status.** Use the [feature map](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#builder-navigation) for the nine internal sections. Deliver a working task before adding another section. Keep the existing private preset available throughout. The first step supports three notice settings. Applying changes invalidates the previous test. For step 2, [private notice draft recovery](NorthWrit-Phase-6B-Agent-Builder.md#private-draft-recovery) compares two tabs, supports selective reapplication and checks for a saved draft after a dropped response. Later gates still require separate evidence.

| Order | Owner and outcome | Evidence required |
| --- | --- | --- |
| 1. Describe and review · AG05 | Web and product implement the [notice interpretation rules](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#task-interpretation). Confirm structured changes locally before using the current API. | The sample request proposes a two-day threshold, findings only and original-term comparison. Ambiguous, conflicting and mixed unsupported requests cause zero changes or sends. Verify keyboard navigation, focus recovery and a narrow viewport. |
| 2. Protect tested drafts · AG05, AG09 | Web and API preserve [unsaved edits](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#applying-changes-and-recovering-edits) and enforce draft identity. | Apply a suggestion to a passing draft. Verify the old pass disappears and save stays blocked until retest. In two tabs, reject a stale save, compare changes and reapply without losing either draft. Repeat with a dropped response and an account switch. |
| 3. Reuse a private version · AG04, AG09 | Matter engineering enforces [private and saved review eligibility](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#copying-into-a-matter). | Start a private review, inspect evidence and cancel without sharing. Copy once, test and explicitly enable. Deny stale checkpoints, expired reviews, withdrawn evidence, another actor and duplicate copies. Verify source retry invalidates the test. |
| 4. Constrain execution · AS05, AG03, AG10 | Security and runtime enforce the permission rules below at the API and worker. [Agent permissions](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b11--agent-permissions--as05-ag03-and-ag10) covers Contract Review skills and specialists. [Tools](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b12--tools--ag05-and-as05) adds its one optional operation. Model routes remain. | Exercise allowed and denied operations. Revoke a Skill, model route or source after queueing. No unauthorized read, send, approval or fallback may succeed. |
| 5. Evaluate and release · AG05, AG09 | Product, legal and operations compare versions and exercise the lifecycle below. [Versions](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b13--versions--ag09) and [comparison](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b14--compare-versions--ag05) cover private Contract Review versions. Model usage and legal review of results remain. | Capture failures and usage, reject an untested release, suspend a queued job, roll back, retire a version and verify the audit trail. Firm distribution stays in 6D. |

For steps 1–3 extend the [workspace tests](../../apps/web/src/app/%28pages%29/agents/page.test.tsx), [database exercise](../../apps/api/scripts/verify-matter-agents.cjs) and [signed-in browser journey](../../tests/browser/e2e/matter-library-acceptance.spec.ts). Repeat on fresh and upgraded schemas. For steps 4–5 use real permission changes, workers and durable records. Follow the [builder verification commands](NorthWrit-Phase-6B-Agent-Builder.md#verification). Record the build, environment, revision, reviewer, expected and actual outcome, and evidence location for each gate.

#### Permissions per agent version

The version declares requested capabilities. Keep secrets in the existing credential store and reference only the authorized connection. A firm administrator limits the available choices. The API and worker intersect the request with current firm policy, actor permissions, Matter membership, source grants and step requirements. Deny undeclared or missing grants. Recheck on save, test, activation, start, resume, handoff and immediately before a protected read, write, export or disclosure. A model, document or tool response cannot expand these permissions.

| Capability | Allowed scope and failure behavior |
| --- | --- |
| Identity and evidence | Bind each run to its actor, workspace, Matter and version. Declare required source types in the template. Resolve exact document and playbook versions in the Matter. Stop on missing or changed evidence and request renewed review. |
| Instructions and memory | Keep reviewer notes private and outside model input, shared results, logs and exports. Memory defaults off. Any later opt-in follows [Matter memory controls](NorthWrit-Phase-6A-Agent-Memory.md) for purpose, actor, Matter, retention and deletion. Never clone memory. |
| Models and budgets | The first notice preset is rule-based. For later model-backed steps require an authorized provider, model, processing boundary and limits for attempts, elapsed time, tokens and spend. Reject disallowed routes before sending. Pause on exhaustion without switching providers. |
| Skills, tools and handoffs | Pin the specialist and Skill version, approved operations, input fields and output type. Transfer only the permitted evidence. Installation conveys no grant. Keep external tools unavailable until the applicable 6C checks pass. |
| Decisions | Bind a decision to the intended reviewer, operation, revision, evidence and expiry. An author cannot remove mandatory gates. Saving a version, enabling a Matter setup, sharing a report and approving a Folio each require their own authority. |

#### Playground and evaluation

Use the same versioned synthetic examples for comparisons. Include a passing case, a failed threshold, an absent schedule under each critic, a withdrawn source and an unsupported claim. For the notice example, verify the 17-day change only when selected, a 2-day excess, a pass at minimum 2 and a failure at 3. The rule simulation checks arithmetic and policy. Test cited excerpts and the draft through the actual Matter worker.

For each attempt record the version, fixture, expected and observed result, evidence references, failed step, reason, retry count and elapsed time. For model runs capture the authorized route, token counts and measured cost. Separate zero model calls from unavailable cost. Compare versions by completion rate, source support, p50 and p95 latency and spend per completed task including retries. Scope analytics to authorized records and omit raw prompts, notes and document text.

Apply the [evaluation profile](#evaluation-profile). Missing limits or measurements leave the relevant evaluation open. Require live inference for model-backed acceptance. For the rule-only example verify zero provider requests and zero model tokens. Keep independent legal evaluation pending until a qualified reviewer supplies the sample and decisions. A synthetic pass cannot approve a legal conclusion.

#### Version lifecycle and audit

Private Contract Review versions follow these states through [Versions](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b13--versions--ag09). Saving a tested draft is the private release. General definitions will use the same states. A private release is available only to its owner. It cannot grant Matter access or distribute a definition to a firm.

| Transition | Required behavior |
| --- | --- |
| Draft → Tested | A passing server test binds the exact draft, dependencies and policy version. A failed test retains the editable draft and failure reason. Changes invalidate the pass. |
| Tested → Published privately | The owner explicitly confirms release. Recheck tests, permissions and limits atomically. Create an immutable revision. Matter copies still require separate evidence tests and activation. |
| Published → Suspended | The owner or authorized administrator pauses new starts and queued work. Pause active work before its next protected step. Record the reason. Only the owner or authorized administrator may resume a suspended version after fresh validation and access checks. |
| Published or Suspended → Retired | Prevent new starts for that version. Preserve prior decisions and history. Retirement alone does not change pinned runs. Revoked authority always blocks further protected work. Suspended work cannot resume through retirement. |
| Clone or roll back | Clone settings into a new draft without credentials, grants, source contents, memory or approvals. For rollback, validate the selected historical settings and issue a new revision for future starts. Preserve existing run references. |

Record actor, scope, prior and resulting version, transition, timestamp, reason, test reference and outcome for successful and denied changes. Verify replay cannot duplicate a release. Check that historical evidence remains subject to current access and retention rules.

### LexHub delivery checks

[LexHub](../05-design/NorthWrit-LexHub.md) follows Agents in Home. Discover and Installed support the first NorthWrit Official starters. Preserve direct Matter links and add Firm Private resources only with tested audience restrictions. Reuse the current 23 allocations and the pilot register. Each selected integration needs its own evidence.

| Order and owner | Deliverable | Acceptance evidence |
| --- | --- | --- |
| 6B · API and workspace | Register immutable starter versions, audience, installation and assignment references. Open LexHub after Agents with Discover and Installed for eligible starters. Keep legacy Agents links opening Discover. Support workspace-wide authoring with synthetic samples. | Find a permitted starter and install twice with one result. Verify the installed version opens in My Agents. Test keyboard and narrow-screen navigation, workspace changes, empty results and denied direct links. Cloning cannot transfer a Matter, credentials or source grants. |
| 6C · Integration and security | List approved integrations in **Apps** and **MCP Servers**. Show personal account status in **Connected Apps**. Reuse connector setup, add plugin controls and allow scoped assignment in **Agents → Resources** and **Agent Builder → Skills & Tools**. | Test an authorized operation in an agent and a workflow. Deny missing dependencies, broader scopes, another user's connection and revoked access after queueing. Verify an installation alone cannot read or write. For external filing apply the receipt and approval tests below. |
| 6D · Knowledge and firm administration | Offer selected private packs through Knowledge and manage approved versions through Installed. | Test audience filtering, dependency checks, rejected packages, update, rollback and removal. Confirm existing runs keep references and lose revoked access. |
| 6E · Operations | Recheck the permissions of installed dependencies for selected scheduled workflows. | Disable a plugin or disconnect an account after scheduling. Confirm the job stops before dispatch, gives a recovery path and records the reason. |

The 6B registry does not open a public marketplace or require third-party integrations. When a pilot omits an extension, record the deferral and hide the unavailable action. Keep partner and community publishing, monetization and the public Pack Exchange outside Phase 6.

## 6C–6E — Implement selected extensions

| Increment and owner | Work and acceptance |
| --- | --- |
| **6C · Integration engineering and security** | Use the [LexHub catalog](../05-design/NorthWrit-LexHub.md#target-catalog) for Apps, MCP Servers and Connected Apps. Retain Settings → Connectors for private accounts and add Settings → Plugins for approved capabilities. Evaluate MCP for tools and an agent protocol such as A2A for bounded delegation. Test Connected Agents separately from document filing. Preview and authorize the precise recipient, destination, operation, revision and payload hash before disclosure. Check returned citations. Recheck credentials and authorization at dispatch. After a lost acknowledgement, reconcile the original receipt before retrying. If the outcome is unknown, pause for review. Prove one filed copy and denial after revocation, expiry or edits. |
| **6D · Knowledge, identity and client teams** | Require sanitization, owner approval, audience and version before promoting material to firm knowledge. Test installation, update, revocation and historical references for selected Packs. Verify style and personal libraries stay within scope. Test identity deprovisioning and a real Word-host round trip if selected. |
| **6E · Workflow engineering and operations** | Run selected schedules and event triggers through the same contract as manual starts. Test time zones, daylight-saving changes, duplicate and missed events, ownership transfer, closed matters and escalation. For selected intake or deadline flows, require review of the proposed assignment, date or outgoing message before action. |

**Delivered so far.** [Sharing a Contract Review setup with the firm](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6d1--share-a-setup-with-the-firm--as04-cn03-and-cn06) covers part of 6D. [Schedules](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6e1--schedules--ag06) cover AG06 for Contract Review in 6E. Model-backed steps were [tested and not adopted](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b15--can-the-local-model-read-notice-clauses--ag05). In 6C, a reviewer can [file one approved report to Google Drive](NorthWrit-Phase-6C-Google-Drive-Filing.md), with **Apps** and **Connected Apps** in LexHub. It ran against a stand-in for Google, so the check with a Google test account is open. MCP Servers, plugins and Connected Agents (CN05) are not built.

## Scope and acceptance register

All 23 allocations retain their [feature priorities](NorthWrit-Feature-Disposition.md). AG01–AG03 form the P0 baseline. The proposed 6B build also requires the bounded AS05, AG04, AG05, AG09 and AG10 demonstrations above. Record each 6C–6E selection or deferral, its owner and supporting evidence separately.

| Increment | P0 · 3 | P1 · 13 | P2 · 7 |
| --- | --- | --- | --- |
| 6A–6B · Execution, workspace and authoring | AG01, AG02, AG03 | AS05, AG04, AG05 | AG09, AG10 |
| 6C · Connectors and APIs | — | CN02 | CN04, CN05 |
| 6D · Libraries, Packs, identity and Word | — | AS04, AS06, CN03, CU04, DR05, SA10 | CN06 |
| 6E · Routines and intake | — | AG06, AG07, AG08 | AG12, AG13 |

Keep free-form flow building (AG14) and a public marketplace in the post-pilot backlog. The [Visual Builder](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b8--visual-builder--ag05-and-ag14) shows and edits the fixed Contract Review only. Select further specialists and presets using measured pilot needs.

## Verification and release handoff

Apply **Requirements → Design → Architect → Code → Test → Review** to each increment. Refresh primary research, record decisions and exclusions, review the UI and data contracts, then implement and verify the complete journey. Record the commit, reviewer, environment, commands, outcomes, defects and retests against each selected ID. [Developer guide](../guides/developer.md#required-delivery-process-for-every-phase)

- **Automated checks** include `npm run check:repo`, `npm run check:whitespace`, affected type checks, lint, builds and API, worker and web tests. Extend the [research browser journey](../../tests/browser/e2e/matter-research-acceptance.spec.ts) and [draft journey](../../tests/browser/e2e/matter-drafts.spec.ts). Test migrations and concurrency against isolated real services.
- **Connected acceptance** uses authenticated browser sessions, durable storage, production builds and live inference for AI steps. Include reworded and conflicting inputs. Record citation accuracy, missing evidence, per-step duration, usage, cost and recovery against the agreed rubric. Label replay and mock results separately. Review security, accessibility, operations and legal quality with named owners.
- **Operations** monitors queue age, expired leases, stalled checkpoints, retries, unresolved receipts, denials, usage and latency by version. Alert the operations owner on an unresolved dispatch or breached limit. Use redacted run IDs for investigation. Exercise the alert and record acknowledgement, recovery time and final counts.
- **Recovery** disables new starts for a faulty definition, pauses affected dispatch, reconciles outstanding actions and restores the last compatible definition. Preserve completed records and verify old runs reopen. Retest before resuming.
- **Phase 7 handoff** requires the 6A crash and approval results, both 6B journeys, each Studio and workspace demonstration and every selected extension. Report deferred scope, incomplete metrics and open legal reviews separately. Commit reviewed increments separately and follow protected-branch CI for authorized merges. Track pilot release approval independently.
