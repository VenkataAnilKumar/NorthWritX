# Phase 6A · Review a research memo

## Requirements and design

A Matter editor needs to resume a draft after an interruption, verify its cited version and decide whether to save it for colleagues. In an enabled Research Matter, start from the Assistant or Research, choose the date and provisions, write the finding and explicitly start a source check. Reopen the private run by ID, inspect the evidence, revise, stop or approve the exact memo. Only the resulting memo joins shared Matter history. Keep direct manual saving available.

Success means one run per identical request, no implicit save, one memo per approved revision, no authority from a previous role and recovery after browser or worker interruption. Stale results, unavailable evidence, conflicting decisions and exhausted budgets must have observable outcomes. The check verifies source identity and date coverage. Legal reasoning and sign-off remain with the editor.

## Architecture and research

On 2026-12-19 we reviewed [Harvey Agents](https://www.harvey.ai/platform/agents), [LangGraph interrupt semantics](https://docs.langchain.com/oss/javascript/langgraph/interrupts) and [PostgreSQL row locks](https://www.postgresql.org/docs/17/explicit-locking.html). Adopt a resumable legal task with a visible human decision. Replayed steps must be safe. Use the [existing queue decision](../decisions/0007-governed-agent-runtime.md), database row locks and a single transaction for the internal memo and completion. No new runtime dependency.

The first workflow is deterministic. Permit only the configured pilot collection and the internal memo operation. Model, token, outbound call and provider spend limits are zero. A worker may check the cited versions, and only an explicit editor decision can create the memo. External receipt recovery remains an independent [6A exit gate](NorthWrit-Phase-6-Implementation-Plan.md#mandatory-action-checkpoint-and-recovery-tests).

## Run contract

The API and worker use the same existing non-production collection settings. The feature is available to the initiating Matter owner or editor. Choose **Matter → Conversations → Create → Check sources for a research memo**, or open **Matter → Research** directly. Find the applicable provisions, enter a finding and choose **Start source check**. The manual **Save memo** path still shares a memo directly. Open the same run from **Your recent source checks** or its private URL. The list shows the latest 25 runs.

| Operation under `/projects/:projectId/research` | Enforcement |
| --- | --- |
| `POST /runs` | The request UUID, actor and Matter identify one start. A changed draft with the same key conflicts. The server resolves the ordered evidence set and inserts a run and a job atomically. |
| `GET /runs` and `GET /runs/:runId` | Recheck collection, actor, workspace and Matter access. Return current matching source text only. Disable response caching. |
| Worker `research.run` | Lock the job and run, verify the current attempt and 600-second lease, recheck editor access, then match the as-of date and exact source digests. Save a checkpoint tied to the actor, Matter, workflow versions, revision, draft and full resolved passages. |
| `POST /runs/:runId/decisions` | Approve the current checkpoint within 30 minutes, submit a revised finding for a new check, retry a partial or failed check, or stop. Revalidate evidence and checkpoint on approval. The memo, output ID and decision commit together. |

The limit is five revisions including retries, three queue claims per revision, up to five pinned passages and one internal memo. Queue payloads carry the Matter ID only. Run events record ordered attempts and decisions separately from the current private finding. A stopped run cannot advance. Deleting the actor or Matter cascades to its private runs. The normal saved-memo rules apply independently.

## Verification

Use the isolated source journey with local test images, Chromium and separate evidence paths. Never point it at a shared database.

```bash
node apps/api/scripts/verify-source-journey.cjs --research-runs --evidence /tmp/nw-runs-fresh.json
node apps/api/scripts/verify-source-journey.cjs --research-runs --schema-baseline 5678a3e --evidence /tmp/nw-runs-upgrade.json
node apps/api/scripts/verify-source-journey.cjs --research-browser --research-ontario --production-web --evidence /tmp/nw-runs-web.json
```

## Engineering review · December 19, 2026

Tested the working changes based on `5678a3e` with Node 24 and PostgreSQL 17. The API, worker and web suites passed 175, 2 and 18 targeted tests respectively. The API build, API test and contract type checks, web type check, changed-file lint, repository, branding and whitespace checks passed.

- Both the fresh install and the upgrade retaining a legacy Matter passed eight isolated checks with real authentication, PostgREST and a separate worker. Concurrent starts returned the same ID. A superseded worker could not publish. A revised finding invalidated the previous checkpoint. Two concurrent approvals committed one memo. Changed attribution, expiry, cancellation, exhausted retries, foreign reads and editor downgrade blocked the affected operations.
- The role-change regression first timed out because the waiting reader held the Matter lock. The final migration locks the run first, then rechecks current authority. The test downgraded the editor during a blocked read and observed HTTP 404 on both database paths.
- The initial browser test opened the conversation list. After correcting the route to the empty Assistant chat and moving the link next to the greeting, Linux Chromium 156 passed with a production web build and the non-production Research API. The journey started a check, reloaded, reopened the same ID from Research, revised the finding, approved revision two and reopened the saved memo with all five attribution notices. This portion took 17.0 seconds in one automated trial including navigation. This measures the browser journey only. The web build emitted existing CSS highlight, DOCX module and metadata warnings.
- The final lock-order adjustment was verified in the isolated database suites. The browser run used the earlier lock order. Windows, human legal review, live model work, external action approval and receipt recovery remain outside this result. The [6A exit criteria](NorthWrit-Phase-6-Implementation-Plan.md#mandatory-action-checkpoint-and-recovery-tests) remain open.
