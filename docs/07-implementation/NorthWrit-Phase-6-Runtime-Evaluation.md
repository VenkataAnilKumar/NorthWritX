# Phase 6.0 runtime evaluation

**December 19, 2026 · Engineering experiment and self-review.** Use NorthWrit's PostgreSQL runner with explicit domain steps for 6A. Both approaches recovered approved writes, and both relied on NorthWrit to check the decision, reconcile receipts and prevent replay. LangGraph added checkpoint storage and another execution state to coordinate. The short workload showed mixed latency results. [ADR 0007](../decisions/0007-governed-agent-runtime.md) · [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md)

## Question and scope

Can a lawyer approve one revision, leave the application and trust a replacement worker to finish the same task once? Compare direct step dispatch with a LangGraph.js graph inside the same job runner. Scope the trial to AG01 resumability, AG02 execution evidence and AG03 approval. The experiment uses synthetic records, a programmatic reviewer and a controlled destination. Product acceptance still requires actual users, matter permissions, the UI, the legal workflows and approved evaluation thresholds.

## Prototype and method

- **Baseline.** The checkout at `2ad666d` matched the tree of `604fc45`. Built the API with Node 24.22.1. Used a separate PostgreSQL 17.12 instance and PostgREST 14.12. Loaded the [queue table and claim function](../../apps/api/schema.sql) and invoked the compiled [processClaimedJob](../../apps/api/src/lib/dbq/runner.ts) through a test handler. The controller requested one claim per delivery. Production polling, Redis and the full application schema were outside the experiment.
- **Task.** Local Ollama 0.40.16 ran Qwen2.5 3B at temperature zero, seed 23 and a 2,048-token context. Each synthetic agreement had an original 30-day period and a replacement 47-day period. Assert the generated number is 47, persist the proposed content, pause for approval, then file the approved content. Use one task at a time. The model call went directly to the loopback inference service.
- **Shared controls.** Both prototypes committed the initial task and job together. Two concurrent submissions competed to record one decision and enqueue one continuation. Bind the scope represented by the run ID, operation, test destination, reviewer, revision and exact content to a digest. Check a synthetic access flag, content and expiry before dispatch. One logical write per run allowed the run ID to serve as the destination key. Multi-action workflows require a key per logical action.
- **Variant.** The direct path resumed from the task record. The graph used extract, review and dispatch nodes with a thread per run, an interrupt, synchronous PostgreSQL checkpoints and a resume command. Checkpoints contained references. Both variants kept the same application decision and receipt ledger. Framework tracing was disabled.
- **Recovery.** Kill the worker before dispatch, after the destination commit and after receipt persistence. Backdate each interrupted claim by 601 seconds to exercise the existing 600-second stale-claim rule immediately. Force a fourth interruption after the destination commit and simulate unavailable receipt lookup. Restore lookup and reconcile using a separate operator script. The destination used a separate schema in the same isolated database with an independently committed row and unique key.

## Observations

Each path ran 39 tasks. The 78 runs produced 156 completed queue jobs, including eight reclaimed after forced worker termination. Each run generated the expected number once and accepted one of the two approval submissions.

| Scenario per path | Trials | Observed for each path |
| --- | ---: | --- |
| New worker processes | 11 | One cold model start and ten warm starts. Every task resumed under a fresh worker and filed once. |
| Resident worker | 21 | One warm-up and twenty measured tasks. Each filed once. |
| Permission revoked, payload edited, approval expired | 3 | Three denials and zero filings. |
| Three crash boundaries | 3 | Each replacement worker recovered one filing and one receipt. |
| Receipt lookup unavailable | 1 | One committed filing and a visible partial state in the database. Operator reconciliation recovered the receipt without dispatching again. |

Final independent ledger query per path found **36 completed tasks, 36 matching destination records and receipts, three denied tasks and zero duplicate filings**. The graph could finish a node while the domain record remained partial. The same distinction applied to queue completion. Reviewers need the domain status.

### Timing and storage

Timings are in seconds. Percentiles use nearest rank. Resident runs alternated the order of the two paths in pairs after priming each once. The separate process suite ran the direct path first, then the graph. Both suites used the same short prompt and included automatic approval submission. The restart measurements begin when the claim is eligible again.

| Measure | Direct | LangGraph.js |
| --- | ---: | ---: |
| Resident first token p50 / p95, 20 per path | 0.126 / 0.433 | 0.148 / 0.296 |
| Resident completion p50 / p95, 20 per path | 0.411 / 0.797 | 0.485 / 0.698 |
| Fresh processes, warm model completion p50 / p95, 10 per path | 1.770 / 2.137 | 3.036 / 3.676 |
| Cold model completion, one observation per path | 8.521 | 9.968 |
| Recovery before dispatch / after write / after receipt | 0.631 / 0.735 / 0.609 | 1.316 / 2.311 / 2.607 |
| Median bytes in domain and queue rows, resident | 564 | 564 |
| Median additional bytes in graph checkpoint rows, resident | 0 | 6,987 |
| Prompt plus generated tokens per task | 71 | 71 |

The direct path had lower resident median completion and faster worker replacement. The graph had lower resident p95. The small sample, repeated prompt, process startup and host variability limit extrapolation. Storage sums PostgreSQL row sizes for the task, jobs and graph checkpoint tables. It excludes indexes, destination records, WAL and table overhead. No metered provider was used. Infrastructure spend was unmeasured.

Use the direct results as provisional comparison points for this fixture at concurrency one. Measure representative contract and memo workloads separately before agreeing operational limits. The operator intervention, claim backdating and direct polling exclude natural failure detection and reviewer wait. Both variants need end-to-end recovery measurements before operational sign-off.

## Dependency and platform review

The isolated npm install contained 38 package entries including peers and transitive dependencies, with integrity metadata on all entries. Package manifests declared MIT on 36 and ISC on two. Product manifests and the workspace lockfile retain the existing stack. If adoption is reconsidered, verify pinned distributions, notices, maintenance and migrations against the [licensing record](../../NOTICE.md).

| Component | Version and license | Decision |
| --- | --- | --- |
| Existing NorthWrit queue and PostgREST client | Application AGPL-3.0-only, client 2.118.0 | Reuse queue delivery and fencing. Keep a dedicated run history beyond queue retention. |
| @langchain/langgraph and @langchain/core | 1.8.1 and 1.5.6, MIT | Tested interrupts and thread recovery. Defer graph adoption for this bounded workflow. |
| @langchain/langgraph-checkpoint and @langchain/langgraph-checkpoint-postgres | 1.2.3 and 1.2.0, MIT | Separate checkpoint schema, setup migrations, retention and version compatibility would need ownership. |
| pg | 8.23.1, MIT | Isolated SQL controller and checkpoint pool. Production keeps its existing database interfaces. |
| LangSmith and @langchain/langgraph-sdk | 0.16.1 and 1.18.3, MIT | Transitive packages. Keep external traces disabled pending a data-handling decision. |

Official sources checked December 19, 2026. LangGraph resumes interrupted nodes from their beginning, so pre-interrupt effects require replay safety. OpenAI handoffs can pass conversation history unless filtered. Microsoft Agent Framework checkpoints at superstep boundaries. For NorthWrit, pass only authorized references and define the approval boundary in the domain. The OpenAI and Microsoft comparisons were documentation reviews. [LangGraph interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts.md) · [Persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence.md) · [OpenAI handoffs](https://openai.github.io/openai-agents-js/guides/handoffs/) · [Microsoft checkpoints](https://learn.microsoft.com/en-us/agent-framework/workflows/checkpoints)

## Design walkthrough for 6A

| Lawyer action | Expected experience | Engineering check |
| --- | --- | --- |
| Start from Assistant or Workflows | Confirm matter, source versions, permitted tools and estimated usage. | Retrying the same start opens one run. |
| Pause and leave | Return from the Matter to the exact finding, version and pending decision. | Persist the checkpoint before releasing the worker. |
| Approve | Inspect operation, content, recipient and destination. See one accepted decision across sessions. | Reject stale submissions and recheck access at dispatch. |
| Encounter failure | Show the failed step and preserved results. Show an uncertain filing as pending reconciliation. | Block a second dispatch until the prior outcome is known. |
| Recover | Resume safe work and open the filed copy's receipt. | Match the original key, content and destination. |
| Stop | Keep completed evidence and identify any in-flight action awaiting reconciliation. | Block new calls, reject late updates and reconcile outstanding receipts. |

## Recovery regression after review

The first experiment aged the queue claim while the five-minute approval stayed fresh. A real worker waiting for the 600-second reclaim threshold could find an expired approval after the destination had already committed. The first prototype also inferred the next action from the presence of a summary and protected only the queue's final status against stale workers. The timing table above describes that original experiment. Use the [corrected recovery suite](../../scripts/phase6-runtime/README.md) for failure behavior.

The second experiment used the compiled runner, isolated PostgreSQL and PostgREST, and streaming Qwen2.5 3B inference. It ran 26 individual cases plus batches of two and four tasks per runtime. It verified 126 queue jobs including 28 reclaimed jobs. Every job reached a terminal queue state. The independently committed destination records matched the domain receipts.

| Runtime | Runs | Filed with matching receipt | Denied | Cancelled | Duplicate filings |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct PostgreSQL | 32 | 20 | 9 | 3 | 0 |
| LangGraph.js on the same runner | 32 | 20 | 9 | 3 | 0 |

- **Expiry and reconciliation.** Advancing both clocks by 601 seconds denied a fresh filing. After a destination commit the worker recovered the original receipt even after expiry, revocation, cancellation or edits. When lookup was unavailable, a separate reconciliation job resolved the partial outcome after lookup returned.
- **Checkpoint replay.** Killing the worker immediately after saving the result or just before queue completion left the run waiting for review. Replaying preparation preserved the generated result and required an explicit decision. Replaying a finished delivery preserved the original filing.
- **Concurrent execution.** Two claimants competed for one job. Four competed after the first worker paused and lost its lease. The replacement completed the action. The late worker failed its domain claim check and the queue's own fence preserved the winning result. Separate batches used distinct synthetic contract and fictional research questions. Swapping the actor, workspace, matter or run identifier blocked context retrieval.
- **Cancellation and permission changes.** Applying each change after the first token prevented persistence and filing. A second check after recording intent prevented dispatch if access changed or the run was cancelled. The fixture discards invalidated results while the local model finishes generating.

The prototype locks the claim and domain rows while checking the controlled destination. The destination uses a second database connection and one key per run. Before adopting any remote adapter, exercise per-action keys, bounded calls, interrupted networks and reconciliation under that adapter's actual guarantees. The trial uses simulated time, synthetic permissions and short extraction prompts. It establishes neither natural detection latency nor throughput limits for full legal documents. [PostgreSQL row locks](https://www.postgresql.org/docs/17/explicit-locking.html) · [LangGraph interruption and replay](https://docs.langchain.com/oss/javascript/langgraph/interrupts.md)

## Verification and remaining evidence

The API build passed. The four focused enqueue and runner suites passed 44 tests, including stale-claim fencing. The isolated controller asserted expected outputs, decisions, denials, recovery counts and final receipts. The trial database, REST sidecar and dedicated model server were stopped after verification.

The comparison is an engineering self-review. The original experiment used an operator script for partial outcomes. The recovery regression uses a queued continuation. Real matter permissions, live adapters, multi-host workers, provider cancellation, legal quality, accessible screens and deletion controls require the [6A and 6B acceptance tests](NorthWrit-Phase-6-Implementation-Plan.md#mandatory-action-checkpoint-and-recovery-tests). Product, security and operations owners still need to agree on workload limits and review the decision. Human legal review and independent CiteCheck calibration remain on hold.
