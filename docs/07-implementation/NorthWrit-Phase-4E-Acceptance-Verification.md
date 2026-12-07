# Phase 4E — Connected matter acceptance verification

Prepared November 17, 2026 on `7fb51fe` plus this candidate. The [acceptance plan](NorthWrit-Phase-4E-Acceptance-Plan.md) selects a model-free matter/source/draft/export journey and adversarial access checks. This record does not close all Phase 4 allocations or establish legal/citation quality.

## Finding and correction

The first real queued-upload check reproduced an authorization failure: an editor opened and sealed an upload, the worker was paused, the owner revoked the editor, and the normal worker subsequently completed/published the document. Admission-time access was being reused after queueing.

The additive `20261117_02_upload_publication_access.sql` migration rechecks the captured session actor's current matter role at document publication, exact upload-version/replacement writes and completed-result publication. It reuses the current project access function, including organization membership/overrides and archival state. Viewer downgrades and revoked access fail closed. Replacement matching uses that upload's resource identity, so a different queued replacement does not veto unrelated edits. Existing migrations, ownership and source/package boundaries remain intact.

The worker treats this refusal as terminal `upload_access_revoked`, preserves it across retries and handles final result-publication refusals through the same terminal path. The shared web/Word upload client explains the permission change and avoids a blind retry. The lifecycle startup contract advances to version 3 and requires all three enabled publication triggers; updated API/worker processes refuse a database that has not applied the migration. The pre-existing lifecycle override is not used in verification.

These new database barriers cover matter-bound uploads. Other upload scopes and wider queued legal/AI execution require their own selected acceptance; this increment does not claim a universal background-work authorization proof.

## Verification boundaries

Use real local Auth, PostgREST, API, filesystem storage and the existing standalone worker. The API runs with its supported `WORKERS_MODE=none` topology. Only this run's worker is paused for deterministic queue checks. The database tests also place an upload at specific publication boundaries, then revoke/downgrade its actor and attempt real persistence operations. These controlled persistence fixtures complement normal-worker execution; they are not a replacement for it.

The connected Chromium test uses two independent cookie sessions, real sign-in, an actual UI upload and processing, exact source selection, draft creation/edit/history/restore, real DOCX ZIP/XML verification, viewer write denial, valid foreign-source substitution denial and post-revocation matter/source/history/export refusal. It mocks no API response. Browser state, passwords, logs and raw artifacts remain private temporary data. Safe JSON outcomes are the reviewable evidence.

The web harness copies candidate source into a run-owned temporary layout, reuses installed dependencies and the candidate configuration, preserves relative aliases and uses a local build directory. Config-loader release metadata and disk cache are adapted only in that copy. It loads no real application `.env`, modifies no tracked config and performs no deployment. PostgreSQL readiness waits for its final TCP server, avoiding the image's transient bootstrap socket.

## Results

| Check | Outcome |
| --- | --- |
| Fresh disposable database | 17 acceptance groups passed, including the connected Chromium owner/viewer journey |
| Upgrade from committed `7fb51fe` schema | Same 17 groups passed after applying the new migration; legacy matter metadata preserved |
| Migration repeat | Publication migration replayed successfully in the upgrade run |
| API worker/lifecycle, migration ledger, boot ordering, architecture and dependency cycles | 109 tests passed across six files |
| Shared client/upload/error regressions and diagnostic vocabulary | 98 tests passed across four files |
| Web architecture and emitted-code vocabulary | Seven checks passed across two files |
| API production/test, web, Word and browser-spec type checks | Passed |
| Web lint | Zero errors; 29 existing warnings |
| Repository, branding, whitespace and staged review | Passed |

Safe outcome records: [fresh](evidence/phase-4e-connected-fresh.json),
[upgrade](evidence/phase-4e-connected-upgrade.json). Both record the tested Git
baseline and dirty candidate tree because verification preceded the commit.
Only run-owned containers, network, private browser data and temporary files
were removed. The seven existing preview containers were preserved.

The connected test refreshes the matter source list after processing and
supplies the actual web origin on direct cookie-authenticated mutations.
Existing source-detail denials use 403; hidden matter/draft and source-URL
issuance denials use 404. The negative checks preserve these route contracts
and verify editor permission separately from origin protection.

## Reproduction

From the repository root with Node 22+, local Docker, the three cached images named by the runner, installed dependencies, LibreOffice and Chromium:

```bash
node apps/api/scripts/verify-source-journey.cjs --acceptance \
  --evidence /tmp/northwrit-phase4e-fresh.json
node apps/api/scripts/verify-source-journey.cjs --acceptance \
  --schema-baseline 7fb51fe --evidence /tmp/northwrit-phase4e-upgrade.json
node apps/api/scripts/verify-source-journey.cjs --acceptance --production-web \
  --evidence /tmp/northwrit-phase4e-production-web.json
```

`--production-web` builds the web candidate in the same disposable layout and runs Chromium against `next start`. The normal acceptance run uses `next dev`. Both connect to the run's real API and database.

`--api-port`, `--gateway-port` and `--web-port` select unused unprivileged ports. `NORTHWRIT_CHROMIUM_PATH` selects an installed browser; the default is `/usr/bin/chromium`. The opt-in Playwright project is `isolated-matter`, provisioned only by the runner's private fixture. It is excluded from ordinary account-backed/synthetic projects. This remains manual acceptance evidence, not an adopted required GitHub job.

## Limits and rollout

Existing source-file URLs are bearer capabilities valid for up to 3,600 seconds. The test distinguishes successful redemption of a previously issued URL from current permission: revocation denies new URL issuance and authenticated draft exports, while the issued source capability remains usable until expiry. It does not claim an hour-long wait/expiry test. This policy needs release/security review; changing it is separate from the demonstrated queued-publication defect.

Apply the new migration before updated API/worker rollout. No migration was applied to the existing preview or a production database. Run-owned infrastructure is labelled and removed by the runner, with cleanup recorded in evidence; unrelated containers/volumes are preserved.

This November 17 run covered the selected journey without a model. Later work tracks live AI, private recovery, client acceptance, and GitHub CI separately. See the follow-up for current gates.

## Phase 4 acceptance follow-up

Folio History (SO04) now compares two saved draft revisions from Revision history. The comparison shows text changes and both sets of source references when references change. NorthWrit reads both exact revisions through the authenticated, matter-scoped API. The comparison leaves editor text, recovery copies, saved revisions, and approval state untouched. It uses the existing word-diff utility and highlights additions and removals with semantic markup. Filevine documents version history, and Word documents an original-versus-revised comparison that preserves both sources. Those workflows informed the separation between reviewing changes and restoring a revision. [Filevine document management](https://www.filevine.com/platform/document-management/) · [Word document comparison](https://support.microsoft.com/en-us/office/compare-document-differences-using-the-legal-blackline-option-dbfc7351-4022-43a2-a0c4-54d1898702a0)

All seven GitHub CI jobs passed for validation commit `fdf930b`, including the separate fresh and pinned-upgrade database jobs and the unsigned Apple Silicon smoke test. [GitHub run](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/46090030745) · [CI inventory](NorthWrit-CI-Inventory.md)

On November 27, the fresh database and the upgrade from `7fb51fe` each passed 18 isolated acceptance groups. The connected Chromium run verified saved-revision comparison for an editor and a viewer, changed source locators, and denial after revocation. It also verified recovery after reload, browser Back and Forward, and a fresh sign-in, along with concurrent-save conflict and explicit discard. These checks start after the recovery checkpoint is confirmed saved. The separate owner/viewer browser tests covered denied comparison reads, retry, and preservation of unsaved text while comparing. Both passed, as did 28 focused web tests, targeted lint, and the web and browser type checks.

The matter chat route now rechecks matter access and conversation write permission while a turn runs, before tool batches, before emitting final citations, and before saving the response. The isolated API test paused a provider request, revoked the editor, and observed the turn stop in about 1.6 seconds. It emitted no assistant answer or citations, saved no assistant message, and denied resuming the conversation. Background jobs and actions already in flight have separate access boundaries.

The runner used by the fresh and upgrade acceptance jobs now exercises this case through the real API, database and Auth service. A loopback provider holds the stream open while the owner revokes the editor. The runner checks provider cancellation, absence of answer and citation frames, absence of a persisted assistant message, and denial of subsequent chat access. The provider fixture serves only this authorization check. On December 1, the fresh database and the upgrade from `7fb51fe` each passed 19 local acceptance checks under Node 22, including connected Chromium. Both runs cleaned up their disposable resources.

The runner also tests queued and in-flight matter memory. It completes a synthetic turn through the chat API with the worker stopped and confirms the editor’s turn queued a project-memory job. If the owner revokes the editor before the worker starts, the worker skips the inaccessible job, makes no provider request and preserves the memory content and revision. For in-flight revocation, the fixture holds the provider response until the worker starts inference. The same valid write tool response updates memory while the editor retains access and returns `access_revoked` after revocation. The revoked case preserves the memory content and revision.

The Chromium diagnostics traced the Back/Forward failure to HTTP 429. The checkpoint saved successfully, but the next recovery reads exhausted the same loopback-IP budget used for fixture setup and both browser sessions. The acceptance runner now gives its disposable API a bounded budget of 1,000 general requests per window. The fresh and upgraded reruns each passed all 21 checks on Node 22, including the original Chromium assertion that restores the exact saved text after Back/Forward navigation. Both runs cleaned up their disposable resources.

## Phase 4 closeout checklist

On December 7, 2026, Venkata, the named Phase 4 sign-off owner, approved acceptance for the verified web workflow and bounded AI evaluation. Windows browser validation is scheduled for Phase 7. [Client validation milestone](NorthWrit-Phased-Delivery-Plan.md#phase-7--pilot-validation-and-release-preparation-planned)

On December 3, Venkata approved local Ollama Qwen2.5 3B, synthetic contract pairs up to 24,000 indexed characters, and a 30-second maximum response time for bounded single-term lookup.

On December 3, the Phase 4 closeout candidate passed all 21 connected Chromium checks on both fresh and upgraded databases using the production web build. PR #18 passed all nine applicable checks and merged as `495b13e`. NorthWrit CI and all three container build jobs passed again on the merge commit. [PR #18](https://github.com/VenkataAnilKumar/NorthWritX/pull/18) · [Main CI](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/47146910582) · [Container builds](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/47146910586)

The approved bounded AI evaluation and its fixes merged in PR #20 as `f10ef65`. Post-merge NorthWrit CI and all three container builds passed. [PR #20](https://github.com/VenkataAnilKumar/NorthWritX/pull/20) · [Main CI](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/47246326535) · [Container builds](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/47246326508)

| Acceptance gate | Closure evidence |
| --- | --- |
| Live AI quality and speed | Passed on the approved bounded synthetic profile. Every evaluated answer or withholding decision passed the 30-second target. The longest scored run took 7.2 seconds. The 24,000-character service-credit case passed twice. [Approved evaluation profile](NorthWrit-Phase-4-Model-Reliability.md#approved-phase-4-evaluation-profile) |
| Authorization | Main CI passed connected fresh and upgraded database runs, including queued upload revocation. The local runner also covers active-turn cancellation, queued matter memory revocation before inference and denial of an in-flight memory write after revocation. On December 1, 82 focused API tests passed across five files covering active turns, citation handling, memory, source downloads and job handlers. Exercise additional cross-service operations selected for the pilot, including client sharing and ethical walls if selected. |
| Web clients | Passed for the approved Phase 4 web scope using the production build and connected Chromium on Linux. The simulated Office checks passed. Real Word-host citation and editing verification applies if a later pilot scope includes the add-in. [Client verification](NorthWrit-Phase-4-Client-Verification.md) |
| Pilot scope and sign-off | Accepted by Venkata on December 7 for the verified web and bounded AI scope. Pilot-wide scope and reviewer assignments remain Phase 2 decisions. Optional fact sheets, matter templates and dashboard, client rooms, ethical walls, and Word-host verification are outside this acceptance scope. [Phased delivery plan](NorthWrit-Phased-Delivery-Plan.md) |
| GitHub checks required on main | Passed. On December 7, GitHub reported `main` as protected. The active ruleset requires all six NorthWrit CI checks from GitHub Actions and blocks branch deletion and force pushes. Post-merge CI passed at `a47d91d`. [Branch rules](https://github.com/VenkataAnilKumar/NorthWritX/settings/rules) · [Main CI](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/47254920558) |

Subsequent [source-link revocation work](NorthWrit-Source-Download-Revocation-Verification.md) replaces newly issued storage links with revocation-checked links. The one-hour direct-storage behaviour above records the earlier candidate; legacy already-issued links retain their original expiry.
