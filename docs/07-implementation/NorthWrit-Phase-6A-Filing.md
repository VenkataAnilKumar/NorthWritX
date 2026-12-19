# Phase 6A · Independent filing approval

## Requirements and design

A Matter editor must be able to approve a research memo without authorizing a filing. In a disposable synthetic Matter, review the exact operation, destination, recipient, memo revision and content first. Require a second explicit decision. The editor can stop a queued filing or request a receipt check after an uncertain outcome. Never claim that a stop withdrew an already committed filing.

The acceptance target is one durable destination record, one receipt and one completion after concurrent submissions or process death. Require zero new records after revocation, expiry, cancellation, a changed payload or missing evidence. Receipt recovery must still work after any of those changes without disclosing the content.

## Architecture

On 2026-12-19 we reviewed [Harvey Agents](https://www.harvey.ai/platform/agents), [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests) and [PostgreSQL conflict handling](https://www.postgresql.org/docs/17/sql-insert.html). Adopt the ability to follow a task through completion with a stable operation key and independent evidence of its outcome. Preserve NorthWrit's own approval and Matter access rules.

A filing belongs to one completed source check. The API and worker use the existing research module, queue and service-only PostgreSQL functions. The test destination uses a separate ledger and transaction behind PostgREST in the disposable database. Its adapter is installed only by the isolated verification script. No provider credentials, configurable outbound URLs or live connectors are involved.

## Operation and recovery

Only the isolated fixture sets both `NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID` and `NORTHWRIT_TEST_FILING_MATTER_ID` to the same synthetic Matter. The API and worker reject production and the Ontario collection. The [destination procedures](../../apps/api/scripts/test-filing-destination.sql) are absent from the fresh-install schema and migrations. The adapter shares a PostgreSQL instance with the test application, so the destination can recheck authorization inside its acceptance transaction. Every real connector still requires an independent evaluation of its own guarantees.

The completed run exposes a private filing resource at `/projects/:projectId/research/runs/:runId/filing`. Read with GET and submit one of the following decisions with POST.

| Action | Outcome |
| --- | --- |
| Prepare | Resolve the pinned evidence and approved memo. Show the revision, content, target and digest. The review expires 15 minutes after preparation. |
| Approve | Bind the authenticated editor, organization, Matter, memo, checkpoint, bytes, operation key and expiry. Persist the decision and queue one job atomically. |
| Cancel | Stop pending work. If dispatch already started, the original destination receipt determines the final outcome. |
| Reconcile | After an uncertain response, request a lookup only. A confirmed absence requires another approval before filing. A failed lookup leaves the action paused. |

The worker holds a current queue lease when it records intent, checks the actual bytes at dispatch and records the receipt and completion in separate transactions. Replays first inspect the local receipt and then the destination ledger by stable key and digest. Lookup needs no client content. An accepted receipt survives later revocation while private content remains access-controlled.

## Verification

Run on the disposable source journey stack with local test images and Chromium. The final command runs the production web build against the synthetic development API.

```bash
node apps/api/scripts/verify-source-journey.cjs --research-filings --evidence /tmp/nw-filing-fresh.json
node apps/api/scripts/verify-source-journey.cjs --research-filings --schema-baseline a91dc11 --evidence /tmp/nw-filing-upgrade.json
node apps/api/scripts/verify-source-journey.cjs --research-browser --production-web --evidence /tmp/nw-filing-browser.json
```

## Engineering review · December 19, 2026

Tested the working changes based on `a91dc11` using a disposable Auth service, PostgreSQL 17, PostgREST, the real API and standalone worker. All nine checks passed on a fresh installation and again after upgrading from that commit with a pre-existing Matter. The production web build used a non-production API. Linux Chromium exercised a synthetic research memo through separate review, reload, explicit filing approval and reopening the same receipt. No material left the disposable stack.

- The API, web and worker suites passed 185, 7 and 2 targeted tests respectively. These include malformed and hostile receipt responses, disabled production access, stale UI recovery and a stopped filing. API and web builds, affected type checks, changed-file lint and repository checks passed. The web build retained CSS highlight, DOCX module and metadata warnings.
- The [recovery suite](../../apps/api/scripts/verify-research-filings.cjs) withholds successful responses at the gateway and kills the worker. An initial harness rule intercepted only HTTP 200, so it missed a bodyless success after the source checkpoint. The corrected rule covers all 2xx responses. Reclaiming the source job left review pending.
- Duplicate approvals committed one destination record, one accepted receipt and one completion. Changed targets, an edited finding, a downgraded editor and cancellation before dispatch produced no new filing. Expiry before delivery required fresh approval. Receipt lookup failure survived reload, and explicit reconciliation recovered the original receipt. After destination commit, recovery worked despite a changed draft, expiry, cancellation and revoked access. After local receipt storage, completion succeeded even with lookup offline.

This verifies a controlled AG03 path. Live inference interruption, independent provider behavior, Windows, legal quality and the wider [6A isolation criteria](NorthWrit-Phase-6-Implementation-Plan.md#isolation-and-malicious-inputs) remain open.
