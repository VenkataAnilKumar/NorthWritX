# Phase 6A · Contract Intake & Review

## Requirements and design

A Matter editor who owns a playbook needs to confirm the governing clauses, leave a review in progress, inspect the exact report and decide whether to share it. The pilot covers one unconditional notice ceiling. Use **Drafts → Contract Intelligence** on a saved draft with two pinned source versions. Preview the finding, then prepare a private report. Reopen the run on that draft, check the proposed wording, missing evidence and counsel follow-up, then save to the Matter. Only the existing Folio reviewer can approve a submitted report. Export remains bound to the approved revision.

Success means one report for one confirmed run, including duplicate submissions, no implicit approval, no stale publication, and durable recovery after a worker or browser restart. For the synthetic acceptance case the editor designates the 47-day amendment over the 30-day original. The 45-day ceiling gives a two-day excess. The editor supplies the missing schedule and audit excerpt. Neither the governing amendment nor the absence of a schedule is inferred by the application.

## Research and architecture

On 2026-12-20 we reviewed [Harvey Agents](https://www.harvey.ai/platform/agents), [Clio legal AI](https://www.clio.com/features/legal-ai-software/) and [PostgreSQL row locks](https://www.postgresql.org/docs/17/explicit-locking.html). Adopt the continuity of a delegated legal task and the ability to draft from Matter context. For AG02 and AG03, reuse the versioned run, queue and current evidence checks. Keep report preparation private and require a separate, explicit save. A lock on the active claim fences worker results. The existing notice report transaction saves the report together with the run outcome.

The scope is deterministic. No provider, live inference or external dispatch is involved. Retain manual preview and direct saving. The [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md) tracks Master Agent routing, memory isolation, live inference and the wider workspace.

## Operation and limits

1. Apply the [run migration](../../apps/api/migrations/20261220_01_contract_notice_runs.sql) and [guided intake migration](../../apps/api/migrations/20261220_02_notice_intake.sql) in order before starting the API and worker. The [worker](../../apps/api/src/modules/work-products/workProducts.noticeRuns.ts) takes a job identifier and lease. The queue payload contains no clauses. Only the editor can list or open their runs. The UI lists the latest 25 for the selected draft revision.
2. The worker validates the editor, Matter, current draft, selected playbook rule, document heads and indexed versions before preparation and again before storing the report. Each preparation permits three worker attempts. A reclaimed job invalidates the previous claim. Stopping a run blocks later publication. Stopping does not delete its audit history.
3. The private report has a 30-minute decision window. Changed evidence or an expired window blocks saving. Restore the exact inputs to retry an interrupted preparation, or preview a new review for changed inputs. Each run permits up to five preparation revisions. Saving commits one draft and its evidence under a stable version identifier. If the response is lost, reload the review to check the outcome.
4. The assigned Folio reviewer can request corrections or approve the submitted revision. Approved export still checks evidence and permissions during finalization. The private run records preparation and save only. Subsequent corrections and approval belong to the linked Folio record.

## Verification

Run from the repository root with a local Docker engine, Node 22, LibreOffice and Chromium. Each invocation creates isolated synthetic data.

```sh
node apps/api/scripts/verify-source-journey.cjs --work-products --evidence /tmp/nw-notice-fresh.json
node apps/api/scripts/verify-source-journey.cjs --work-products --schema-baseline e3b6cf4 --evidence /tmp/nw-notice-upgrade.json
node apps/api/scripts/verify-source-journey.cjs --acceptance --production-web --evidence /tmp/nw-notice-browser.json
```

### Direct review verification at `e3b6cf4`

The working tree was based on `9a66d10`. The first Node 24 runs timed out while indexing the synthetic documents. Node 22.23.4 indexed them with unchanged parser limits. PostgreSQL 17, Auth, PostgREST, the API and a separate worker exercised the following cases.

- Two simultaneous starts shared one run. A second Matter editor could neither list the first editor's review nor stop it. The queue payload was empty.
- The test stopped the worker and simulated two abandoned claims in PostgreSQL. The first claimant's late report was ignored. The restarted worker prepared the report on claim three.
- A changed playbook hid the finding and blocked saving. Restoring the original rule allowed a retry. An expired review withheld its body, finding and checkpoint. An older decision could not save a new preparation.
- Concurrent saves returned one linked draft with the reviewed text and one save event. Cancellation blocked saving. Separate export tests withheld bytes when evidence or access changed during export.

Targeted tests passed for the API (209), web (15) and worker (2). The API build, contract and test type checks, web type check and changed-file web lint passed. The test for a lost save response uses a simulated network failure. Concurrent save and replay checks use the real database.

Fresh and upgraded databases each passed 21 work-product journey checks. The isolated production web build and 30 connected acceptance checks passed on Linux Chromium against the disposable API. The browser reopened a private review after reload, saved the proposal, replayed the decision, submitted revision 1 and received a change request from a second account. The editor revised the report, the reviewer approved revision 2 and the browser verified the approved DOCX. Changing the playbook invalidated approval. All three stacks reported successful cleanup.

The browser run preceded the final wrapping adjustment for the review list and the additional expiry redaction. Web tests, lint and type checks covered the adjusted list. The final fresh and upgrade tests covered expiry redaction and worker recovery. The build retained the existing CSS highlight, DOCX module and metadata warnings. This initial direct review test excluded Windows, live inference, Assistant handoff and human legal evaluation.

## Assistant intake and specialist handoff · AG02, AG03 and AS05

**Requirement.** Start a notice check from the current Matter’s Assistant, identify missing inputs before delegating, and reopen the same private run through Drafts. Require explicit confirmation of the goal, Matter, saved revision, source roles, playbook and private output. A new chat, instruction to a model, or external action is unnecessary for this task.

**Research.** On 2026-12-20 [Harvey Agents](https://www.harvey.ai/platform/agents) described delegated multi-step contract review with cited results. [OpenAI handoffs](https://openai.github.io/openai-agents-js/guides/handoffs/) document structured inputs and filtering what crosses a handoff. Adopt the explicit scope and evidence trail with NorthWrit’s existing worker. The Clio feature page returned HTTP 403 during this pass.

**Design.** Offer Contract Intake & Review in Conversations and the empty Matter chat. Open the Matter’s existing Drafts workspace with a guided task. A link can display a plan but cannot start work. Show the selected draft and next missing input. Preview the matched excerpts and rule, then ask the editor to confirm the handoff. Keep the direct draft workflow available independently.

**Architecture.** The Master Agent uses an explicit task selection with one supported goal. Evidence Review matches pinned passages. Contract Review checks the ceiling. Work Product Drafting receives the verified finding for one private report. These are bounded application functions. The server owns the versioned route, rejects substituted scope and binds the route into the run fingerprint and checkpoint. The worker gets neither chat history nor unrelated documents. Verify shared history after reload, old runs, changed scope, denied roles and duplicate requests. Natural-language routing, model inference, configurable Skills and team critique remain open.

**Implementation.** The [intake request](../../packages/contracts/index.d.ts) includes the task, private output, Matter ID, draft ID, revision ID, two source version IDs and rule digest. The [service](../../apps/api/src/modules/work-products/workProducts.noticeRuns.ts) checks these against the URL and freshly evaluated preview. It dispatches the dedicated `delegate` operation. Apply the new database migration before upgrading the worker and API. An older database cannot silently accept this operation as a direct start.

The [run transaction](../../apps/api/migrations/20261220_02_notice_intake.sql) records the route and a single delegation event with the job. The worker checks the pinned versions before preparing the report. Direct runs keep their original fingerprint and history. Reusing the same request key across direct and guided starts fails. The UI renders the stored assignment on reopen, even after the report is saved. The route carries no authority to approve, publish or file a document.

### Intake verification against the `e3b6cf4` base

The [connected API checks](../../apps/api/scripts/verify-source-journey.cjs) passed all 21 checks on both a fresh PostgreSQL 17 database and an upgrade from the direct-review version. They used Node 22, real authentication, the API, a separate worker and synthetic documents.

- Substituted Matter, product, draft revision, agreement version and rule digest failed before a run was created. The API rejected an injected agent and a request to publish.
- Concurrent starts returned one delegated run. The same key could not be reused for a direct start. A second editor could neither list nor stop the first editor’s run.
- The worker reclaimed interrupted work. Changed evidence and expired review windows blocked stale saves. The same handoff survived retry and save replay. A separate direct start retained the original confirmation event.
- The first API suite run passed 212 of 213 tests. Migration transaction detection exceeded 20 seconds during concurrent testing. All 21 migration tests passed in a separate run with the original timeout. The complete targeted API rerun with one worker passed all 213 tests. The 62 web and two worker tests passed, along with the API build, API test and contract type checks, web type check and changed-file web lint.

The [browser journey](../../tests/browser/e2e/matter-acceptance.spec.ts) passed within the 30 connected checks against a production web build and an isolated API on Linux Chromium. From Conversations the editor chose a pinned draft and confirmed the private handoff. Reopening through Drafts showed the same specialist versions. A separate reviewer requested changes and approved revision 2. The approved DOCX matched the revision and a rule change invalidated approval. A viewer opening the guided URL saw the shared report without private controls.

The browser stack started before the final database operation and worker version guards were added. Both final database runs exercised those guards through the API. Web code used for the browser journey was unchanged. Existing CSS highlight, DOCX module and metadata warnings remained. The empty chat link was checked in code. Windows, live inference and human legal review remain outside this run.
