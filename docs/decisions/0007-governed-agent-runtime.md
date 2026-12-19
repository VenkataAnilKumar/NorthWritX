# ADR 0007 — Governed agent execution

**December 19, 2026 · Recommended after the Phase 6.0 experiment and engineering self-review.** The implementation and operating gates remain open. [Runtime evaluation](../07-implementation/NorthWrit-Phase-6-Runtime-Evaluation.md)

## Decision

Use the API-owned PostgreSQL job runner for the bounded 6A workflows. Represent the legal workflow as explicit, versioned domain transitions. Keep authorization, decisions, receipts and the user-visible run history in NorthWrit. Defer adding a graph framework. Both prototypes recovered the tested writes. The direct implementation needed fewer persisted records, and both required the same domain checks to recover safely.

This choice applies to the fixed research and contract paths. Reopen it when a measured need for parallel branches, dynamic joins, nested human checkpoints or replay justifies another execution layer. Repeat the comparison on that workflow with the same permission, failure and cost tests.

## Boundaries for 6A

| Owner | Contract |
| --- | --- |
| API domain services | Validate actor, workspace, matter and operation. Persist the run and first job atomically. Pin workflow, agent, Skill, policy and source versions. Recheck current authority before each consequential action. Use service facades for research, playbooks and work products. |
| Job registry and worker | Deliver an authorized step by reference. Reuse the claim RPC and fenced completion path. Keep dispatch through the existing [job registry](../../apps/api/src/jobs/registry.ts) and [worker launcher](../../apps/worker/README.md). Redis can accelerate delivery where configured. |
| Run store | Store ordered attempts, usage, evidence references, decisions and receipts independently of expiring queue records. Preserve successful steps after interruption. Apply access checks and retention to history and derived data. |
| Clients | Share typed operations through existing contracts and client packages. Assistant, Workflows, Matter and Agents open one run ID. A reconnect reads the durable run. An explicit stop prevents further work. |

## Recovery rules

1. Commit the current step's result, transition and next job together. Record the intended step on each delivery. A repeated preparation job after the result was saved leaves the run waiting for review. Only a current reviewer decision can advance that version and enqueue one continuation. A replay after domain completion acknowledges the job without repeating the action.
2. Validate the claim and run version when committing a step. The runner's existing fence protects the job row. Domain mutations need their own conditional writes. A worker that has lost its claim must stop before dispatch. Bound calls relative to the lease and test stale workers returning after takeover.
3. For external actions bind approval to scope, operation, recipient, destination, exact revision, payload hash and expiry. Use one stable key per logical action across attempts. Persist immutable intent before dispatch. Recover an existing receipt first. If the receipt is missing, reconcile the original intent through an authorized service and verify the destination and payload. Preserve an already committed effect even if the authorization later expires or the reviewer loses access. Current permissions govern who can see the result.
4. Dispatch a new write only after confirming absence of a prior effect and rechecking the live claim, scope, cancellation, decision, expiry and exact payload. If the prior outcome is unknown, mark it partial and suspend dispatch. Require an adapter with safe deduplication or authoritative reconciliation before enabling automated retries.
5. Cancellation and revocation block new dispatch. Record the outcome of any action already sent. On policy changes, deny new access to revoked material and preserve only the audit history allowed by retention policy.

## Review findings

- The [queue runner](../../apps/api/src/lib/dbq/runner.ts) defaults to a 600-second stale threshold. The original comparison advanced queue time alone, masking expiry of its five-minute approval. The [recovery regression](../../scripts/phase6-runtime/README.md) advances both clocks and tests a late worker. Production recovery time includes detection and polling. Measure that interval before setting a recovery commitment.
- Job delivery success can coexist with a partial legal task. The client's authority is the persisted domain outcome. Monitor both states and reconcile unresolved intents independently of queue cleanup.
- LangGraph's checkpoint restored interrupted execution, but resuming a node can repeat its work. Framework checkpoints also need tenant scoping, expiry, deletion and migration controls. The tested workflows already need application-owned approval and receipt records. [Interrupt semantics](https://docs.langchain.com/oss/javascript/langgraph/interrupts.md)
- Preserve the existing streaming chat path and old workflow definitions. Introduce additive migrations and a per-definition activation switch in 6A. On rollback stop new starts, reconcile dispatched actions and allow authorized historical reads.
