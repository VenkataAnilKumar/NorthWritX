# My Agents · Phase 6B

## Requirements

A Matter editor needs to choose the right starter, leave a long-running review, and return to the decision without searching every draft revision. The [Phase 6 plan](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) identifies Contract Review and Research Memo as the two AG04 demonstrations. AG02 and AG03 require one private run identity and explicit decisions.

On December 21, 2026 we checked [Harvey Agents](https://www.harvey.ai/platform/agents) for legal workflow selection and [Legora Skills](https://legora.com/product/skills) for reusable firm procedures. Clio and Filevine returned HTTP 403. Adopt task-specific starters that disclose inputs, processing and the exact result before starting work. Keep the [notice review](NorthWrit-Phase-6A-Contract-Review.md) and [Ontario memo](NorthWrit-Phase-6B-Memo-Workspace.md) execution paths.

## Design and architecture

- Matter → Agents opens Runs. My Agents offers the permitted starters. Skills describes the fixed procedures they use. Approvals lists the signed-in editor’s pending decisions. Opening a link never starts a job or approves an output.
- Contract Review requires Matter editing access, two saved sources and a playbook rule the reviewer owns. Research Memo additionally requires the configured historical collection and named reviewer. Neither starter accepts arbitrary tools or credentials.
- Query both private histories on the server. Only return navigation identifiers, state, revision and timing. Bind reads to the actor, organization and Matter. Recheck inputs, evidence, role and deadline through the existing operation when opening or deciding. Keep private text out of the index.
- Verify real uploads, the two-day excess over a 45-day ceiling, an independent memo generation, reopening after reload, and denial across Matters and accounts. Verify zero additional runs from navigation and one shared result after a decision.

The directory uses existing workspace pagination and role checks. Selecting a Matter opens its existing Agents page. The directory fetches no report, run or approval data.

## Reviewer walkthrough

1. Open **Agent Workspace** after Workflows on Home. Search for a Matter and select **My Agents**, or use **Matter → Agents → My Agents**. Select **Start Contract Review**. In Drafts, choose a saved draft with two indexed versions. Select your playbook, a notice rule and the two full sentences. Preview the calculation and confirm the governing amendment before delegating.
2. Use **Open review in Agents** or reopen it through **Runs**. Check the exact versions, the operative term, the proposed wording and any missing evidence. Save the report to the Matter only when ready. This produces a draft that still needs Folio review.
3. For the configured pilot reviewer, **Start Research Memo** opens the five-source Ontario exercise. Inspect the sources, draft and six decisions in the [memo walkthrough](NorthWrit-Phase-6B-Memo-Workspace.md#reviewer-walkthrough).
4. Use **Approvals** to reach pending source checks, CiteCheck, revisions, final memo approval or report sharing. Expired items stay in Runs for recovery. An entry in the list confers no authority. The workflow rechecks scope on open and again on a decision. Skills shows the fixed input requirements and processing method of each available starter.

The [run index](../../apps/api/migrations/20261221_04_matter_agent_runs.sql) returns 25 starts per page, newest first. A cursor must belong to the same actor and Matter under an accessible workflow. The index never returns report text, excerpts, prompts or approval checkpoints. Only explicit authenticated operations mutate the underlying workflow.

## Build a private agent

A Matter editor can reuse one completed Contract Review without retyping notice clauses. The [setup and launch records](../../apps/api/migrations/20261221_05_private_notice_agents.sql) point to that editor’s original review.

1. Open **Build Agent**. Choose a saved review, inspect its sources and give the setup a display name. The setup picker shows up to 50 original reviews, prioritizing saved setups.
2. Set the minimum number of days above the playbook ceiling. Use 0 for an unconditional comparison. With a 47-day amendment and a 45-day rule, 3 fails and 2 passes. Save the draft and test it. Inspect the evidence and the result. The comparison uses no model tokens.
3. Enable the tested revision for yourself. Reopen it from **My Agents** and select **Run privately**. A job prepares a new private report. Review it before saving to the Matter. Disabling or editing invalidates activation. Existing runs retain their independent decision and expiry checks.

The server checks actor, Matter, organization and revision. Test, enable and run revalidate the source versions and rule. The client cannot select another model, write destination or tool. General step editing, instructions, reusable inputs across different contracts and shared publishing remain outside this first AG05 increment.

## Verification

Use the [isolated setup](NorthWrit-Phase-6B-Live-Research-Memo.md#reproduce-the-connected-checks) and the [combined fixture](../../apps/api/scripts/verify-matter-agents.cjs). The [browser test](../../tests/browser/e2e/matter-memo-acceptance.spec.ts) exercises both workflows on synthetic data.

```sh
npm run build --workspace apps/api
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --agent-builder --evidence /tmp/private-builder.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --evidence /tmp/my-agents.json
node apps/api/scripts/verify-source-journey.cjs --work-root /tmp --memo-live --memo-browser --schema-baseline bdb76d5 --evidence /tmp/my-agents-browser.json
```

### Local results on December 21, 2026

The upgraded database from `bdb76d5` passed all ten connected checks. Chromium followed the new Home entry into the selected Matter, inspected Skills, reopened the report through Approvals, rejected a three-day threshold, accepted two days and stopped a new private run. The Ontario pilot generated a draft with local Qwen2.5 3B, recorded CiteCheck decisions, exported the approved DOCX and reopened an edited Folio copy with the original citations. The separate builder fixture passed three checks including request replay and withdrawn evidence. All data was synthetic apart from public statutory material.

The focused suites passed 110 web tests and 107 API tests. These results cover a local development web server on Linux. Windows, production deployment and independent legal review were outside this run.

The local model is used solely by the memo exercise. The Contract Review comparison and report assembly are deterministic. This implementation covers the two selected AG04 starters. It does not close the full Phase 6B catalog, independent legal review, multi-reviewer inbox or Windows acceptance.
