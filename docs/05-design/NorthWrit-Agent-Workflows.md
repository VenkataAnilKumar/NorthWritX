# NorthWrit agent and workflow design

**Proposed for Phases 5 and 6.** A lawyer can ask Assistant to review an agreement or select **Contract Intake & Review** in Workflows. Both routes open the same matter-scoped run. The lawyer sees the selected documents, can inspect each finding and approves the exact report revision for export. Contract Intake & Review is the first proposed pilot. The remaining workflows are catalog candidates.

**Available in the bounded web pilot.** Open **Conversations → Contract Intake & Review** or select the same link in an empty Matter chat. Choose a saved draft in that Matter. After previewing the clauses and rule, select **Confirm and prepare privately**. Reopen the draft and expand **Assistant handoff** in the private review to see the assigned versions. This [guided route](../07-implementation/NorthWrit-Phase-6A-Contract-Review.md) covers a single notice ceiling. Automatic delegation and the Workflows entry remain planned.

**Synthetic pilot only.** In the configured Matter, editors can use **Conversations → Find a workflow** to describe a sample task. Optionally [select one line of Matter memory](../07-implementation/NorthWrit-Phase-6A-Agent-Memory.md) to clarify this task. **Use task only** removes the selection. **Suggest workflow** asks the local model to choose notice review, Matter Research or no match. Use **Stop suggestion** while waiting. Reopening Conversations retrieves your latest result and run details. [Choosing a suggestion](../07-implementation/NorthWrit-Phase-6A-Assistant-Routing.md) opens the destination without transferring the task or starting a review.

## One Master Agent and five specialist roles

Assistant is the lawyer-facing entry point for the **Master Agent**. It confirms the goal and matter, proposes a plan, selects skills or delegates steps, and brings the results back to one run history. The lawyer can narrow the scope, correct a finding or stop the run. Each specialist has a defined handoff.

| Specialist | Handoff |
| --- | --- |
| Intake & Planning | Scope, inputs, missing materials and decisions the lawyer must make. For the first pilot the Master Agent can handle this step directly. |
| Evidence Review | Relevant facts, clauses, dates and conflicts linked to exact document versions and passages. |
| Contract Review | Deviations from the approved playbook, the applicable firm position and proposed fallback language. |
| Canadian Research | A brief grounded in permitted Canadian authorities, with jurisdiction, adverse authority and coverage gaps. |
| Work Product Drafting | A versioned report, memo, agreement or client update that incorporates reviewed findings and preserves their sources. |

## What firms configure and reuse

| Surface | Proposed behavior |
| --- | --- |
| Agents → Resources → Skills | Start with skills for NDA triage, amendment precedence, clause comparison, date extraction and memo formatting. Firms can test, approve and version their own instructions. |
| Library → Knowledge | Select authorized matter documents, precedents, playbooks and permitted legal sources. Record the exact source and playbook versions behind each finding. Phase 6 adds firm-wide collections and governed Firm Packs. |
| Workflows | Select a prebuilt job with defined inputs, outputs and lawyer checkpoints. A Routine starts the same workflow from an approved event or schedule and rechecks access when it runs. |
| [Agents → Agent Builder](../07-implementation/NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#builder-navigation) | Clone a starter definition. Select knowledge, skills, permitted tools, output format and approval rules. Test on sample material before enabling the definition. |
| Agents → My Agents → Connected Agents | Delegate a bounded task to an approved external agent. Show the destination and proposed inputs before disclosure. Record its result and sources for review. |
| [LexHub](NorthWrit-LexHub.md) → Connectors or Plugins | Inspect the publisher, required permissions and data destinations. Install or request approval. Track versions in Installed. |
| Settings → Connectors | The connecting user authorizes an account in the selected workspace. Administrators can restrict access without inheriting the connection. |
| Settings → Plugins | Configure permitted operations, dependencies and version policy. A filing plugin depends on a separate document connector. |
| Agents → Resources and Agent Builder → Skills & Tools | Assign an approved capability, restrict its operations and test the selected version. Workflows can reference the same operation. |

NorthWrit checks the actor's current matter, source and tool permissions at execution and before publication or external action. A delegated step inherits only the access it needs. Record definition and skill versions, evidence references, decisions and receipts in the run history under the firm's data policy. Approval binds the reviewed operation, destination and payload. Changing any of them requires renewed approval.

## Proposed workflow catalog

| Workflow | Reviewed deliverable |
| --- | --- |
| Contract Intake & Review | Cited playbook exceptions and proposed redlines for an agreement and its amendments. |
| Canadian Research Memo | A memo grounded in permitted sources, with CiteCheck results and lawyer review before export. |
| Matter Briefing & Timeline | A dated, cited account of material events, conflicts and open questions. |
| Meeting to Matter Tasks | Proposed tasks and owners from an authorized transcript or notes. The lawyer confirms them before creation. |
| Email Intake & Follow-Up | Suggested matter match and draft reply for review before sending. |
| Court Notice & Deadline Review | Proposed dates and supporting passages for confirmation before calendar entry. |
| Draft from Precedent | A draft grounded in an approved precedent and matter facts, with missing inputs flagged. |

## Pilot acceptance scenario

1. The lawyer selects a synthetic agreement, an amendment and the firm's playbook. Assistant confirms the scope. Evidence Review records that the original agreement requires 30 days' notice and the amendment replaces it with 47 days.
2. Contract Review applies the playbook's 45-day ceiling. Its report identifies a two-day deviation and links to the operative amendment and the playbook rule. A missing referenced schedule produces a **Missing evidence** finding. A clause on which the playbook is silent produces **Lawyer judgment required**.
3. Drafting prepares the exception report. The lawyer can open each source and correct a finding. If Phase 2 selects external delegation and outside research is needed, the lawyer reviews the exact question, source material and destination before authorizing the external request.
4. The lawyer approves the exact report revision, exports it and checks its contents. Editing the report requires fresh approval.
5. If Phase 2 selects external filing, the lawyer also approves the destination and payload. The plugin files it and attaches a receipt to the same run. Verify that editing the revision invalidates approval, revoking access stops a queued filing and retrying after a lost acknowledgement produces one filed copy.

Phase 5 supplies the source selection, versioned evidence, CiteCheck, playbooks and approval rules. Phase 6 supplies governed runs, specialist delegation, the builder, routines and integrations. The catalog supports pilot selection within the existing requirement allocations. [Phased delivery plan](../07-implementation/NorthWrit-Phased-Delivery-Plan.md)

## Research behind the proposal

Legora demonstrates a single Agent using reusable Skills and prebuilt workflows. Filevine LOIS illustrates how meetings, email and matter events can feed daily work through Skills and Routines. Harvey's Motion to Dismiss workflow shows a planning agent, parallel research and a drafting agent with lawyer review between consequential steps. NorthWrit applies these patterns to its own matter, evidence and approval model. [Legora Skills](https://legora.com/product/skills) · [Legora Workflows](https://legora.com/product/workflows) · [Filevine LOIS](https://www.filevine.com/lois/) · [Harvey Motion to Dismiss](https://www.harvey.ai/blog/motion-to-dismiss-workflow-lexisnexis)
