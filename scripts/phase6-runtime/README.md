# Phase 6.0 recovery regression

Run this isolated synthetic experiment from the NorthWritX checkout on Node 22 or newer. It exercises the compiled API queue with direct transitions and LangGraph.js. Keep experimental dependencies in a private directory outside the checkout. Install the normal workspace dependencies and build the API first.

## Prerequisites

- Docker with local images `postgres:17-alpine` and `postgrest/postgrest:v14.12`. The harness starts disposable containers with temporary PostgreSQL storage and loopback ports. It loads the queue table and claim RPC from the current API schema, plus its own trial tables.
- A dedicated local Ollama service on `127.0.0.1:11594` with `qwen2.5:3b` available. Use one parallel model request, disable cloud features and run with a clean shell. Model responses are evaluated against synthetic facts.
- A private package directory outside the product with the following exact direct dependencies. The accompanying trial archive includes the tested npm dependency lock for an isolated `npm ci --ignore-scripts` install.

```sh
npm run build:api
trial_deps=$(mktemp -d ../phase6-deps.XXXXXX)
npm install --prefix "$trial_deps" --ignore-scripts --no-audit --no-fund --save-exact \
  @langchain/langgraph@1.8.1 @langchain/langgraph-checkpoint-postgres@1.2.0 pg@8.23.1
LANGSMITH_TRACING=false LANGCHAIN_TRACING_V2=false QUEUE_DRIVER=postgres \
  node scripts/phase6-runtime/run.mjs "$trial_deps"
```

## Read the result

The controller outputs JSON lines. Check the exit code and final destination totals. Two deliberately stale workers exercise the runner's error path. The expected `lost queue claim` diagnostics go to stderr. The assertions verify that the winning claim stays complete, that each successful run owns one matching filing and that denied or cancelled runs have none.

The trial kills its own child workers at defined boundaries. It advances claim age by 601 seconds, and advances approval age by the same amount in the expiry cases. A takeover holds the first worker before dispatch and resumes it after the replacement finishes. Parallel batches run two and four isolated tasks with different answers. The destination ledger uses its own committed transaction on a second connection. The harness stops only its own containers on exit.

The original runtime comparison and this recovery suite serve different purposes. Avoid comparing their timings. This suite uses streaming generation, deliberate process interruption and synthetic permission flags. Its queue and domain timestamps are controlled for correctness tests. [Evaluation and limitations](../../docs/07-implementation/NorthWrit-Phase-6-Runtime-Evaluation.md)
