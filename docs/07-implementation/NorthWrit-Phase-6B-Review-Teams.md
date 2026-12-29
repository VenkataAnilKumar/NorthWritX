# Phase 6B · Contract Review teams

## Requirements and research

[AG10](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) asks whether a lawyer can assign preparation and checking, inspect the handoff and stop unsupported work before sharing it. For a notice ceiling, the concrete decision is whether to circulate a cited comparison alone or include suggested wording. A missing schedule may prevent a reviewer from proceeding.

On December 23, 2026 we reviewed [Harvey Agents](https://www.harvey.ai/platform/agents), [Legora Workflows](https://legora.com/product/workflows), [Clio](https://www.clio.com/features/legal-ai-software/) and [Filevine](https://www.filevine.com/). Harvey and Legora describe organizing repeatable legal tasks into workflows. Clio and Filevine emphasize keeping work connected to the case. NorthWrit uses a task-specific team and keeps the decision in the source Matter. The existing [private review](NorthWrit-Phase-6A-Contract-Review.md) already owns access, evidence, recovery and sharing.

## Design

[Agents → Teams](../guides/user-guide.md#choose-a-contract-review-team) carries only the role choices and attempt limit into the Matter. An editor confirms the draft revision, original agreement, operative amendment and owned playbook rule. The coordinator, evidence and contract checks stay fixed. The team applies to this run. With the inbox flag on, [Legal Teams](NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b9--legal-teams--as05-and-ag10) offers the same choices with a page for each member. Changing an assignment before submission creates a new request identity.

| Decision | Default | Alternative |
| --- | --- | --- |
| Report | Work Product Drafting suggests wording above the ceiling | Findings Drafting omits suggested wording |
| Missing schedule reported by the reviewer | Term Review flags the gap in the report | Completeness Review withholds the report |
| Preparation attempts | Three, including the first | One through five. The editor requests each retry |

The reviewer determines which amendment governs and identifies missing material. The specialists are deterministic. They use no model, tool account or external service. Neither check establishes legal sufficiency. A passing report stays private until the editor selects **Save report to Matter**. Folio approval is separate.

## Architecture and recovery

- [Teams](../../apps/web/src/app/components/agents/NoticeTeam.tsx) rejects ambiguous or unknown links. The [API and worker](../../apps/api/src/modules/work-products/workProducts.noticeRuns.ts) accept only the assigned local versions. Clients cannot supply a finding, report or verdict.
- The [database migration](../../apps/api/migrations/20261223_01_notice_review_teams.sql) binds the assignment to the request fingerprint. The worker checks the current lease and the evidence before preparing and again before returning the result. A saved private setup inherits the original assignment. Earlier reviews keep their original behavior.
- The [report check](../../apps/api/src/modules/work-products/workProducts.noticeReview.ts) recomputes the notice periods, ceiling and excess. It checks the allowed report text, both document and version IDs, digests and locations. An absent location and an empty location mean the same thing. Every other difference blocks the draft. Changing the wording template requires reviewing the matching check and tests together.
- A failed check records the reason without sharing a draft or issuing an approval checkpoint. Correct the inputs in a new review. An interrupted job or expired review can use another attempt only within the assigned limit and while evidence is current. Access, scope, revision and checkpoint are rechecked at save.
- Apply the migration and update workers before enabling the web control. To stop new assignments, revert the web entry point first and retain compatible workers and schema for existing runs. This increment covers notice reviews only. General team composition, independent legal assessment and cross-reviewer approvals remain open.

## Acceptance

Use synthetic documents, existing local Docker images and the [isolated verification runner](../../apps/api/scripts/verify-source-journey.cjs). Run each command separately from the repository root with a private work directory that has room for the web build.

```sh
node apps/api/scripts/verify-source-journey.cjs --agent-builder --work-root "$WORK" --evidence "$WORK/team-api.json"
node apps/api/scripts/verify-source-journey.cjs --notice-team-browser --schema-baseline 8bb108e --work-root "$WORK" --evidence "$WORK/team-web.json"
```

- [Worker tests](../../apps/api/src/modules/work-products/__tests__/workProducts.noticeRuns.test.ts) seed a false excess, extra prose, a different report type and changed citations. Verify rejected work returns no draft.
- [Connected checks](../../apps/api/scripts/verify-matter-agents.cjs) seed a twelve-day excess in place of two days during a retry on a disposable run. They also exercise the two schedule policies, replay, unauthorized options, a spent attempt, blocked save and retry, setup reuse and an explicit decision.
- [Chromium](../../tests/browser/e2e/matter-team-acceptance.spec.ts) follows the team into a Matter, reopens the report after reload, checks specialist versions by keyboard at a narrow width and shares only after the explicit save.

## Review record · December 23, 2026

The first connected run stopped before approval because an absent locator came back from storage as empty text. The corrected worker treats these two representations alike. Tests still reject a changed locator, version or digest.

- All 89 targeted API and 53 web tests passed. The API build, API test, contracts, web and browser type checks, targeted web lint and repository checks passed.
- All five fresh-schema checks passed with real authentication, uploads, PostgREST, API and worker execution. The altered excess produced an `unsupported_claim` event, no approval entry and no usable checkpoint. The service refused a further retry and a save with the old checkpoint.
- All three checks against the upgrade from `8bb108e` passed. Local Linux Chromium ran against Next.js development mode. The findings-only report retained its two-attempt limit and Completeness Review assignment after reload. The handoff opened by keyboard at 390 pixels without horizontal overflow. The editor explicitly saved the draft.
- This evidence covers the bounded AG10 workflow on the web. Production, Windows and live model execution were outside this run.
