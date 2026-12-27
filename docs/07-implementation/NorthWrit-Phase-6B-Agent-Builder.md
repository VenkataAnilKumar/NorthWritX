# Phase 6B · Private Contract Review builder

The [Advanced Agent Builder feature map](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md) links each proposed control to current NorthWrit code, reference implementations and acceptance tests. The [delivery order](NorthWrit-Phase-6-Implementation-Plan.md#advanced-agent-builder-delivery-order) separates proposed work from the existing behavior below.

## Requirements and research

[AG05 and AG09](NorthWrit-Phase-6-Implementation-Plan.md#agent-studio-and-workspace-acceptance) cover authoring, testing and version control. A lawyer reviewing supplier amendments needs to distinguish the increase from the original term from the excess above a playbook ceiling. They also need a way to preserve a reminder for counsel without circulating it to Matter readers.

On December 23, 2026 we reviewed [Legora Skills](https://legora.com/product/skills), [Harvey Agents](https://www.harvey.ai/platform/agents), [Clio](https://www.clio.com/features/legal-ai-software/) and [Filevine](https://www.filevine.com/). Legora describes reusable working methods. Harvey presents task-specific legal workflows. Clio and Filevine connect work to matters and team procedures. NorthWrit adopts a reusable procedure with explicit inputs and a separate test in the destination Matter. The earlier preset stored a label and a threshold. Its browser calculation could not establish which revision the user had tested.

## Design

The [user guide](../guides/user-guide.md#install-and-reuse-a-starter) follows LexHub → My Agents → Agent Builder → Matter → Build Agent. Each installation holds one private draft. A lawyer can leave and reopen it, test it with synthetic numbers, then save a passing version. A failed test stays available for correction. Discarding an edit restores the last stored values. Discarding the stored draft returns to the saved version.

| Step | Decision and check |
| --- | --- |
| Compare notice periods | Original 30 days and amendment 47 days give a signed change of +17. The optional `notice-change@1` calculation also supports decreases. |
| Apply the ceiling | A ceiling of 45 gives an excess of 2. A minimum of 3 stops this example. A minimum of 2 permits preparation. |
| Select the report | Choose findings only or proposed wording when above the ceiling. Choose how to treat a reviewer-reported missing schedule and limit attempts to one through five. |
| Review privately | Read the private instructions, evidence and report. Only an explicit save shares the report. Folio approval remains separate. |

The sample checks the arithmetic, threshold and reported schedule policy. It uses no Matter documents, model tokens or external accounts. The [review team](NorthWrit-Phase-6B-Review-Teams.md) checks actual citations and report text during a private run. Counsel still determines which amendment governs and whether material is missing.

## Notice task preview

Manual controls are available immediately. **Describe changes** opens the optional text editor. A valid proposal replaces the editable rule controls until **Apply changes** or **Cancel preview**. The original settings remain available in the comparison.

**AG05 · December 27, 2026.** A reviewer can [describe a notice review](../guides/user-guide.md#describe-a-notice-review) without retyping the settings into several fields. The [feature map](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#task-interpretation) records the supported wording. We checked [Clio](https://www.clio.com/features/legal-ai-software/) and [Harvey Agents](https://www.harvey.ai/platform/agents) for describing a task and reviewing its configuration, [Legora](https://legora.com/product/skills) for reusable methods and [Filevine](https://www.filevine.com/lois/) for repeatable team procedures. NorthWrit limits this first increment to the existing rule-based notice review.

The [local parser](../../apps/web/src/app/lib/noticeProposal.ts) matches complete sentences and rejects ambiguous, unsupported or conflicting instructions. The [preview](../../apps/web/src/app/components/agents/NoticeTask.tsx) pairs each proposed change with its wording and labels manual adjustments. The confirmation leaves the reviewer, attempt limit, sample inputs and private guidance unchanged. Focus moves to the proposal, back to the request on cancellation and to the preset name on application.

The task text stays in component state. Preview and application make no API call. Apply uses the same edit invalidation as the manual controls. **Test example** sends the structured draft and its current identity to the existing API. Saving a version requires a new passing server result after a change. This increment introduces no new model, tool, storage or permission.

### Preview verification

- The [parser cases](../../apps/web/src/app/lib/noticeProposal.test.ts) and [workspace tests](../../apps/web/src/app/%28pages%29/agents/page.test.tsx) ran as part of 75 passing focused web tests. Both TypeScript checks and scoped web lint passed. A separate Chromium render with synthetic records checked the preview, keyboard operation, long input and panel fit at 320, 390, 1050 (dark) and 1440 pixels. Automated axe checks reported no violations in the tested main regions.
- With Node 22, the five database checks and three connected Chromium checks below passed on fresh schemas and upgrades from `459e5e5`. The [database exercise](../../apps/api/scripts/verify-matter-agents.cjs) rejected raw task and proposal properties, left the passing draft intact on rejection and denied a stale version save after a threshold edit.
- The [signed-in journey](../../tests/browser/e2e/matter-library-acceptance.spec.ts) blocked a mixed request, applied the example by keyboard, reopened the saved draft, adjusted a proposed threshold from four to three, retested and saved a private version. It checked that preview and application made no library writes and sampled task phrases were absent from observed POST bodies. It then copied, tested and ran the preset in a Matter. An initial run clicked Remove before Installed finished loading. The test now waits for the destination heading before confirming removal.
- These checks used Linux Chromium, Next.js development mode and synthetic data. They cover rule-based authoring. Production, Windows, live inference and general agent authoring remain outside this result.

## Private draft recovery

**AG05 and AG09 · December 27, 2026.** A reviewer edits a threshold in one tab while updating private instructions in another. Refreshing the workspace used to close the editor and lose the unsaved threshold. The [recovery flow](../guides/user-guide.md#recover-a-private-notice-draft) lets the reviewer keep that one edit without overwriting the instructions.

The [HTTP conflict response](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/409) identifies a disagreement with current state. [Dify’s workflow service](https://github.com/langgenius/dify/blob/476ced03e7ca35d0ba4d40beaf732e161941d066/api/services/workflow_service.py) also checks a draft identifier before accepting an update. NorthWrit retains its existing draft ID and version checks. Consistent with the explicit review steps described by Harvey and Clio, the reviewer decides which settings to keep.

The [comparison](../../apps/web/src/app/components/agents/NoticeDraftRecovery.tsx) reads the latest settings separately. If the stored identity is unchanged, the reviewer can return to the same form. If a test succeeded but the response was lost, opening the matching draft restores the server result without repeating the test. Reapplied fields invalidate that result. Only editable settings can cross into the new draft. The editor keeps unsaved text in memory for the current account and workspace. Losing access or removing the installation clears the editor when detected.

## Architecture and recovery

- The [editor](../../apps/web/src/app/components/agents/NoticeStudio.tsx) invalidates the displayed result on edits. The [service](../../apps/api/src/modules/agent-library/agentLibrary.service.ts) accepts a closed set of steps, up to 500 characters of private guidance and numeric sample terms. Guidance is displayed as text. It cannot issue commands or grant access.
- The [migration](../../apps/api/migrations/20261223_02_agent_builder.sql) serializes updates on the signed-in user's installation. Every draft write and test replaces the draft ID. Saving a version requires the current draft ID, expected preset revision and a passing server result. A stale write fails and opens a comparison in the current editor. Previous saved versions can be restored as new revisions.
- A copy requires the latest saved version and an eligible original Contract Review in the same workspace and Matter as the evidence. [Copy eligibility](NorthWrit-Phase-6B-Agent-Builder-Feature-Map.md#copying-into-a-matter) includes unexpired private reviews. The lawyer can reuse evidence without sharing the first report. The copy carries the workflow, instructions, name and threshold. Synthetic examples and document grants stay behind. Local name and threshold edits require another evidence test. A launch uses the copied team and the job checks its calculated change against the pinned clauses. Reviewer instructions appear in the private setup and pending review, outside the shared report.
- Existing versions without a workflow retain the source review's team. Apply the migration and update API and workers before the web client. Older clients must refresh to save with the new draft ID. Removing the installation hides its draft and versions. Disable existing Matter copies separately to prevent new launches. Preserve the schema and compatible workers for in-flight reviews.

## Verification

### Draft recovery · December 27, 2026

- Starting from `13745fa`, 98 focused web tests passed across seven suites. The [workspace tests](../../apps/web/src/app/%28pages%29/agents/page.test.tsx) cover partial reapplication, version changes, offline retry, loss of access and late responses after account or workspace changes. Web and browser TypeScript checks and scoped web lint passed. The separate production web build passed with one existing CSS warning about `::highlight`.
- The [signed-in Chromium test](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed all three connected checks on a fresh database and after upgrading from `459e5e5`. Both runs used two tabs, synthetic records and the development web server on Linux. At 390 pixels a stale test returned HTTP 409. The reviewer kept a local threshold and the other tab’s note, with no write or inherited pass. A second conflict exercised cancel and confirmed discard. Dropping a successful test response produced one POST and a recoverable passing draft. The journey continued through version save, Matter setup and run. The upgraded run included the final changes for validation errors and remote-only edits. The focused tests cover those branches directly.
- A separate component render used stubbed services. The comparison and discard confirmation passed keyboard checks at 320, 390, 1050 (dark) and 1440 pixels. There was no horizontal overflow or automated axe finding in the tested main regions under WCAG 2.0 and 2.1 A and AA rules.

### Agent experience refinement · December 27, 2026

The [six review findings](../05-design/NorthWrit-Agent-Experience-Review.md) were exercised with synthetic data on Linux, starting from `a9a5e43` with the local changes applied. The [database checks](../../apps/api/scripts/verify-matter-agents.cjs) passed on a fresh schema and an upgrade from `459e5e5` (six checks each). A private copy left the source report unshared. Incorrect checkpoints, another account, duplicate copy and an expired source failed. Retrying reset the setup to draft. Cancellation removed the source from the setup list.

The [signed-in Chromium journey](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed on both schemas using the development web server, API and worker. It exercised the unsupported audit request, mixed task, retained instructions, optional preview, private evidence inspection, cancellation, copy, activation, run and history. The final removal of a duplicate shortcut was checked in component tests and a separate browser render. This work used a rule-based comparison. Live inference, Windows and lawyer usability testing were outside this run.

The focused suites passed 84 web and 47 API tests. Automated checks of eight component states at 320, 390, 1050 and 1440 pixels found no horizontal page overflow or axe violations under the tested WCAG 2.0 and 2.1 A and AA rules. Those layout checks used stubbed services.

### Reproduce the database and browser checks

Run each command separately from the repository root with the isolated services and a private work directory. Use synthetic data only.

```sh
node apps/api/scripts/verify-source-journey.cjs --agent-builder --work-root "$WORK" --evidence "$WORK/builder.json"
node apps/api/scripts/verify-source-journey.cjs --agent-builder --schema-baseline 459e5e5 --work-root "$WORK" --evidence "$WORK/builder-upgrade.json"
node apps/api/scripts/verify-source-journey.cjs --agent-library-browser --work-root "$WORK" --evidence "$WORK/builder-web.json"
node apps/api/scripts/verify-source-journey.cjs --agent-library-browser --schema-baseline 459e5e5 --work-root "$WORK" --evidence "$WORK/builder-web-upgrade.json"
```

- The first database run exposed a JSON field selection error. Grouping the workflow lookup before subtracting allowed keys fixed validation. The [fresh database run](../../apps/api/scripts/verify-matter-agents.cjs) then passed all five checks, including rejected client results and tools, stale edits, failed samples, restoration, copy independence and a worker-generated 17-day change. The report excluded the private reminder.
- The [Chromium workflow](../../tests/browser/e2e/matter-library-acceptance.spec.ts) passed all three connected checks after upgrading from `459e5e5`. It reopened a draft, checked a failed minimum and missing schedule, versioned a passing example, tested the copy, enabled it, opened the private result and stopped the run. It also exercised a 390-pixel viewport and the other activity entry points.
- The targeted suites passed 91 API tests and 54 web tests. The connected run used Linux Chromium and Next.js development mode. Windows and a production web build were outside this check.

This increment covers the Contract Review starter. Free-form workflow graphs, executable model instructions, external tools and firm publishing remain open. The broader Phase 6B acceptance requirements still apply.
