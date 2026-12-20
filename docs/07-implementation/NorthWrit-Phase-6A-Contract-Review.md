# Phase 6A · Contract Intake & Review

## Requirements and design

A Matter editor who owns a playbook needs to confirm the governing clauses, leave a review in progress, inspect the exact report and decide whether to share it. The pilot covers one unconditional notice ceiling. Use **Drafts → Contract Intelligence** on a saved draft with two pinned source versions. Preview the finding, then prepare a private report. Reopen the run on that draft, check the proposed wording, missing evidence and counsel follow-up, then save to the Matter. Only the existing Folio reviewer can approve a submitted report. Export remains bound to the approved revision.

Success means one report for one confirmed run, including duplicate submissions, no implicit approval, no stale publication, and durable recovery after a worker or browser restart. For the synthetic acceptance case the editor designates the 47-day amendment over the 30-day original. The 45-day ceiling gives a two-day excess. The editor supplies the missing schedule and audit excerpt. Neither the governing amendment nor the absence of a schedule is inferred by the application.

## Research and architecture

On 2026-12-20 we reviewed [Harvey Agents](https://www.harvey.ai/platform/agents), [Clio legal AI](https://www.clio.com/features/legal-ai-software/) and [PostgreSQL row locks](https://www.postgresql.org/docs/17/explicit-locking.html). Adopt the continuity of a delegated legal task and the ability to draft from Matter context. For AG02 and AG03, reuse the versioned run, queue and current evidence checks. Keep report preparation private and require a separate, explicit save. A lock on the active claim fences worker results. The existing notice report transaction saves the report together with the run outcome.

The scope is deterministic. No provider, live inference or external dispatch is involved. Retain manual preview and direct saving. The [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md) tracks Master Agent routing, memory isolation, live inference and the wider workspace.

## Operation and limits

1. Apply [the migration](../../apps/api/migrations/20261220_01_contract_notice_runs.sql) before starting the API and worker. The [worker](../../apps/api/src/modules/work-products/workProducts.noticeRuns.ts) takes a job identifier and lease. The queue payload contains no clauses. Only the editor can list or open their runs. The UI lists the latest 25 for the selected draft revision.
2. The worker validates the editor, Matter, current draft, selected playbook rule, document heads and indexed versions before preparation and again before storing the report. Each preparation permits three worker attempts. A reclaimed job invalidates the previous claim. Stopping a run blocks later publication. Stopping does not delete its audit history.
3. The private report has a 30-minute decision window. Changed evidence or an expired window blocks saving. Restore the exact inputs to retry an interrupted preparation, or preview a new review for changed inputs. Each run permits up to five preparation revisions. Saving commits one draft and its evidence under a stable version identifier. If the response is lost, reload the review to check the outcome.
4. The assigned Folio reviewer can request corrections or approve the submitted revision. Approved export still checks evidence and permissions during finalization. The private run records preparation and save only. Subsequent corrections and approval belong to the linked Folio record.

## Verification

Run from the repository root with a local Docker engine, Node 22, LibreOffice and Chromium. Each invocation creates isolated synthetic data.

```sh
node apps/api/scripts/verify-source-journey.cjs --work-products --evidence /tmp/nw-notice-fresh.json
node apps/api/scripts/verify-source-journey.cjs --work-products --schema-baseline 9a66d10 --evidence /tmp/nw-notice-upgrade.json
node apps/api/scripts/verify-source-journey.cjs --acceptance --production-web --evidence /tmp/nw-notice-browser.json
```

### Engineering review on 2026-12-20

The working tree was based on `9a66d10`. The first Node 24 runs timed out while indexing the synthetic documents. Node 22.23.4 indexed them with unchanged parser limits. PostgreSQL 17, Auth, PostgREST, the API and a separate worker exercised the following cases.

- Two simultaneous starts shared one run. A second Matter editor could neither list the first editor's review nor stop it. The queue payload was empty.
- The test stopped the worker and simulated two abandoned claims in PostgreSQL. The first claimant's late report was ignored. The restarted worker prepared the report on claim three.
- A changed playbook hid the finding and blocked saving. Restoring the original rule allowed a retry. An expired review withheld its body, finding and checkpoint. An older decision could not save a new preparation.
- Concurrent saves returned one linked draft with the reviewed text and one save event. Cancellation blocked saving. Separate export tests withheld bytes when evidence or access changed during export.

Targeted tests passed for the API (209), web (15) and worker (2). The API build, contract and test type checks, web type check and changed-file web lint passed. The test for a lost save response uses a simulated network failure. Concurrent save and replay checks use the real database.

Fresh and upgraded databases each passed 21 work-product journey checks. The isolated production web build and 30 connected acceptance checks passed on Linux Chromium against the disposable API. The browser reopened a private review after reload, saved the proposal, replayed the decision, submitted revision 1 and received a change request from a second account. The editor revised the report, the reviewer approved revision 2 and the browser verified the approved DOCX. Changing the playbook invalidated approval. All three stacks reported successful cleanup.

The browser run preceded the final wrapping adjustment for the review list and the additional expiry redaction. Web tests, lint and type checks covered the adjusted list. The final fresh and upgrade tests covered expiry redaction and worker recovery. The build retained the existing CSS highlight, DOCX module and metadata warnings. No Windows client, live model, Master Agent handoff or human legal evaluation was exercised.
