# Research memo handoff · Phase 6B

## Requirements

The designated Matter editor needs to resume the same private AG01 run from Research or Agents, inspect its sources, and continue an approved memo in Folio without retyping it or losing the source record. Measure one durable draft per shared memo, zero drafts from stale or unauthorized requests, and zero inherited approvals. This addresses part of AG01–AG04 in the [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md).

A primary-source check on December 21, 2026 found [Harvey’s Agents page](https://www.harvey.ai/platform/agents) groups legal workflows and specialist tasks. Adopt a task entry point and resumable history for the reviewer. Clio and Filevine returned HTTP 403. Keep the existing [Ontario pilot](NorthWrit-Phase-6B-Live-Research-Memo.md) limits and use the existing Matter draft editor, version comparison and source review.

## Design and architecture

- Show Agents only for the configured reviewer. Start or resume from Runs. Retain the same permissions, source decision, private history, CiteCheck and revision-bound approval in both views. Inspect the passage in place without losing the current assessment.
- After approval, explicitly create a separate shared Folio draft. Open it through the Drafts tab and link back to the saved memo. Changes cannot modify the original or inherit its approval. The run remains private.
- Recheck the current run, checkpoint, organization and source catalog on the server. Use the existing version writer in the same transaction. A unique memo origin survives later revisions. Reopening must never replace a later edit.
- Verify the live source set and six assessments before and after rendering a draft DOCX. Keep the historical working draft available to authorized Matter readers when review becomes stale and block export. Preserve quotations and the statutory notice.

## Reviewer walkthrough

1. Open the configured Matter → **Agents** → **My Agents** → **Start Research Memo** → **Retrieve memo sources**. Start a run or choose a previous entry in **Runs**. The [combined list](NorthWrit-Phase-6B-My-Agents.md) shows 25 starts per page. **Refresh runs** reloads current decisions.
2. Use **Open run in Research** or **Open run in Agents** to move between the two views of one run. Submit decisions and edits before leaving the page. Use **Inspect section 19** to check the application in place.
3. After the source, CiteCheck and final approval steps, choose **Create Folio draft**. This is a separate sharing decision. Only the approved finding is copied into the draft body. The Matter can already read the referenced memo. The private run and earlier proposals stay with the reviewer.
4. In **Drafts**, edit the working copy and **Save revision**. Follow **Review original memo and citations** to compare the first approved text with the current draft. **Open Folio draft** returns to the current version, including revisions saved by another authorized editor.

The approved download remains on the memo. Folio exports carry a draft label. If a quotation or notice is missing, restore the exact text and save a revision. If a source or assessment changes, return to Research for a new review. Presence checks cannot establish that new prose is supported. The existing contract review approval process remains separate.

## Reproduce

Follow the [isolated pilot prerequisites](NorthWrit-Phase-6B-Live-Research-Memo.md#reproduce-the-connected-checks). The [API exercise](../../apps/api/scripts/verify-live-memo.cjs) also tests a fresh schema. The [Chromium journey](../../tests/browser/e2e/matter-memo-acceptance.spec.ts) adds the browser and can test the upgrade from the preceding commit.

```sh
npm run build --workspace apps/api
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --evidence /tmp/folio-fresh.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --memo-browser --schema-baseline 651b6c9 --evidence /tmp/folio-upgrade.json
```

The feature uses the existing nonproduction pilot settings. Removing the reviewer configuration hides the agent and prevents new handoffs. Existing shared drafts retain their history and access rules. Withdrawing the source collection blocks their export. Handoff does not invoke a model. The application still uses the local model for the original analysis.

## Verification on December 21, 2026

- The API build, contract and application type checks, browser spec type checks, focused lint, repository validation, branding and whitespace checks passed. The focused suites passed 104 API tests and 53 web tests.
- Both a fresh database and an upgrade from `651b6c9` passed with a separate worker and live local Qwen2.5 3B. Two concurrent handoffs produced one product. Repeating the request after editing left the newer version intact. The original memo remained unchanged. Requests with a stale decision, injected draft text, another account or a mismatched Matter were denied.
- The draft DOCX contained the independent edit and draft label. Removing a quotation or withdrawing the source blocked export. A focused test simulated invalidation during rendering and withheld the bytes.
- Connected Chromium on Linux used the development web server, real authentication and persisted data. The reviewer entered Agents with the keyboard, continued the same run in Research, reloaded, reopened the run from history and inspected section 19 at 390 pixels without horizontal overflow or losing focus. The reviewer requested changes, approved the corrected memo, downloaded its DOCX, created the Folio draft, saved a second revision, reloaded it, reopened it from Agents and followed the original citation.
- The two API generations each reported 372 input and 36 output tokens. Elapsed times were 68.65 and 14.12 seconds on this host. These observations do not establish a response-time target. Both disposable verification stacks completed cleanup.

## Boundaries

This covers one prebuilt agent on one synthetic Ontario exercise. Review decisions in automation are scripted. Human legal review, editing in Folio before approval, a cross-Matter agent catalog, cross-reviewer approvals, Assistant and Workflows entry points for AG01, Windows verification and rollout remain open.
