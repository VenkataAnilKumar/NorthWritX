# AG01 · Live Ontario Research-to-Memo pilot

## Requirements and design

A reviewer needs to inspect the exact law before inference, leave the workflow and return to check each paragraph against its source. This [Phase 6B exercise](NorthWrit-Phase-6-Implementation-Plan.md#research-to-memo-acceptance--ag01) uses the [Phase 6A run contract](NorthWrit-Phase-6A-Research-Runs.md). It covers one synthetic Ontario email exchange as of November 27, 2026. The [reviewed example](NorthWrit-Phase-5B-Ontario-Memo-Review.md) supplies the evaluation criteria. The expected answer stays outside inference.

On December 21, 2026 we consulted [Harvey Agents](https://www.harvey.ai/platform/agents) for supervised workflows and [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs) for schema constraints. The direct Clio and Ontario web requests returned HTTP errors. This exercise uses the existing [admitted Ontario collection](../../apps/api/src/modules/research/research.ontario.ts) with its attribution and historical coverage limit.

### Reviewer workflow

1. In the configured Matter, open Research → Research to Memo → Retrieve memo sources. Review the fixed facts and the selected text of sections 19, 3(1), 26, 28 and 31 of the Electronic Commerce Act, 2000. Check the version, coverage and limitations.
2. Approve the sources to queue a private draft. Return through Your memo runs to review the result or stop it. The run history records decisions, timing, model token counts and revisions.
3. Review the five quoted provisions and the application to the facts. For each, choose a CiteCheck state and explain the decision. An unverified or contradicted claim requires changes. Edit the application and submit a new revision, then reassess all six entries. Errors in a statutory quotation require correction through source admission.
4. Inspect the exact memo text and approve the revision to share it and its six assessments with the Matter. Reopen the saved citations or download the approved DOCX. Its source record includes the version, canonical URL and SHA-256 digest for each passage.

## Architecture and review

Free-form trials overstated enforceability and misstated the scope of section 26. The [worker](../../apps/api/src/modules/research/research.drafting.ts) now sends the question, synthetic facts, scope and **only section 19** to the [local model](../../apps/api/src/modules/research/research.inference.ts). There is no chat history, model-supplied citation, tool call or remote fallback. The model identifies the two communication methods, whether the parties required another method and whether the provision permits electronic form. The server renders those four fields as constrained prose. An uncertain or inconsistent response cannot produce an affirmative conclusion. The server inserts all five attributed quotations and their identifiers verbatim from the approved collection. Exact text and digest checks establish source identity. The reviewer decides legal support.

The [database operation](../../apps/api/migrations/20261221_02_live_research_memo.sql) rechecks organization membership, the designated editor and the pinned collection. Each decision is bound to a run, revision and checkpoint with a 30-minute review window. One active job per reviewer and Matter is allowed. Each approved attempt allows one request, with a 240-second deadline, a 112-token output cap and a 2,048-token input usage check. At most two attempts and five versions are available. A failed attempt needs explicit reopening and approval to dispatch again. The first generation survives edits. Approval saves the memo and all six assessments in one transaction.

If coverage is lost, withhold the draft and block approval and export. Restore the identical collection to reopen a private draft. Start a new run for a different version or an invalidated shared memo. The export service checks the approval before and after rendering. An additional assessment invalidates the old export. Cancellation discards late model output. The manual research workflow remains available.

## Reproduce the connected checks

Use Node 22+, the installed workspaces and browser dependencies, Playwright Chromium, Docker with the images required by the [isolated journey](../../apps/api/scripts/verify-source-journey.cjs), and local Ollama with cloud access disabled on `127.0.0.1:11434` and `qwen2.5:3b` installed. Build the API first. The harness creates its own synthetic accounts, database and Matter. Use a writable work directory outside the checkout.

```sh
npm run build --workspace apps/api
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --evidence /tmp/ag01-fresh.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --memo-browser --schema-baseline ebabf5d --evidence /tmp/ag01-upgrade.json
```

For manual testing in an isolated development stack, configure the API and PostgreSQL job worker with the same `NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID`, `NORTHWRIT_MEMO_ORG_ID`, `NORTHWRIT_MEMO_REVIEWER_ID` and `NORTHWRIT_MEMO_MODEL=ollama/qwen2.5:3b`. Choose an existing Matter editor in that organization. Production and the Shield organization are excluded. Raw model logging disables generation.

## Engineering verification · December 21, 2026

| Check | Observed result |
| --- | --- |
| Upgrade from `ebabf5d` and connected Chromium on Linux | Passed on the development web server. A second live draft survived reload. The test requested changes, verified revision two, downloaded the approved DOCX and reopened the exact section 19 citation from the saved memo. |
| Final fresh schema and separate worker | Seven connected checks passed, including cancellation before and during inference, worker restart, source loss before and after drafting, recovery without another generation, inaccessible organization, stale decisions, extra assessment and withdrawal after approval. The withdrawal test supplied an empty catalog to the database operation. |
| Live API generation | The fresh run reported 372 input tokens and 36 output tokens in 18.67 seconds. The upgrade run took 21.11 seconds. These are individual observations. |
| Regression checks | 458 API tests, 10 web tests and two worker tests passed. The API build, contracts, API test types, web and browser types, focused web lint, repository validation, branding and whitespace checks passed. |

The first generation identified both emails and the absence of a different required method. Its conclusion was limited to form. The reviewer exercise added the invited reply to the named address and retained the consent, other-law, prescribed-requirement and exclusion passages. The test compared all five quotations with the admitted text, checked the saved revision, and inspected the downloaded DOCX for the edit and five digests. The earlier approval of the historical example does not certify these generated drafts.

## Acceptance limits

The [API exercise](../../apps/api/scripts/verify-live-memo.cjs) and [Chromium journey](../../tests/browser/e2e/matter-memo-acceptance.spec.ts) use scripted reviewer decisions. The editor role does not verify professional qualifications. Human legal review of generated output remains pending. This pilot uses a specialized Research memo editor with a single editable application paragraph. The subsequent [Agents workspace and Folio handoff](NorthWrit-Phase-6B-Memo-Workspace.md) supports general editing of a separate draft after approval. Arbitrary legal questions, Windows verification and production rollout remain outside this result.
