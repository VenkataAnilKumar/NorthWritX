# Phase 5E — Folio approval

**Status.** Evidence capture, revision-bound review and approved DOCX export are implemented and verified for the contract notice report. Product and legal sign-off on the pilot remains pending. [Phase 5D acceptance review](NorthWrit-Phase-5D-Contract-Review-Plan.md#pilot-acceptance-review)

## Requirements

A reviewing lawyer needs to approve one saved revision of a work product and download the approved copy with its sources, scope, limitations and approval record. When an input relevant to that decision changes, the workspace must explain why the approval can no longer be used. The same report and language in a subsequent revision need a separate review decision. [Evidence contract](NorthWrit-Phase-2C-Experience-AI-Evidence-Contracts.md)

| Primary product material checked December 17, 2026 | NorthWrit decision |
| --- | --- |
| Harvey describes lawyers reviewing cited output and accepting or rejecting tracked edits. [Harvey Agents](https://www.harvey.ai/platform/agents) | Keep the exact evidence and proposed wording visible when the lawyer decides whether to approve the report. |
| Clio describes configurable human approval points within Matter workflows, with access governed by permissions. [Clio legal AI](https://www.clio.com/features/legal-ai-software/) | Place the review and decision on the saved Matter work product and require an explicit reviewer grant. |
| Filevine describes drafting, review and redlining in Microsoft Word. [Filevine LOIS](https://www.filevine.com/lois/) | Deliver a DOCX with the reviewed text and decision metadata so counsel can inspect the same report in Word. |

## Design

1. An editor saves the report and submits the current revision for review. The review panel shows its scope, revision, cited agreement and amendment, playbook rule, proposed wording, and open questions alongside the draft.
2. A designated reviewer with current Matter edit access requests changes with a reason or approves the exact revision. A changes request stays in that revision’s history. The editor saves and submits a successor after making corrections. An approved revision displays the reviewer and decision time.
3. Keep the existing draft DOCX action and add an explicitly labelled **Export approved DOCX** action. The server confirms eligibility again after rendering. When evidence or review state has changed, show the reason and let the reviewer reopen the current report and its evidence. The approved DOCX records scope, limitations, sources, revision, reviewer and approval time.

For the pilot, a Matter owner designates one reviewer by the confirmed account email of an existing Matter editor or owner. Reviewers must retain Matter edit access, and the revision author cannot decide their own revision. The assignment grants review authority within the Matter and records the owner who made it. Optional PDF or Excel formats and external delivery remain later decisions under SO06 and AG03. [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)

## Architecture and implementation order

1. **Persist dependencies at report creation.** Bind a server-managed evidence record to the immutable work-product revision in the existing save transaction. Use document and version IDs, file digests, indexed text revisions, the selected playbook and rule identities, and a comparable rule fingerprint. Capture the current version heads for cited documents when relevant so promotion of new agreement or amendment evidence is detectable. Retain historical citations to the original agreement and executed amendment. Existing reports whose rule and text-revision provenance exists only in editable body text require regeneration for the approved path.
2. **Add state and decision history.** Keep review transitions and reviewer attribution in backend-owned records keyed to the immutable revision. Expose `draft`, `in_review`, `changes_requested` and `approved`. Evidence invalidation returns an approved item to `in_review` with a stored reason while preserving the original approval event. Protect transitions with the expected revision and current review state. A successor starts in `draft`.
3. **Finalize exports against live access and dependencies.** Reuse the Matter work-product, document authorization and DOCX modules. Use an approved-export finalization transaction to re-read Matter access, the current work-product revision, active reviewer decision and the exact evidence snapshot after rendering. Coordinate locks with document, playbook and access mutation paths. Record the approved revision and byte digest at finalization. Reject stale decisions with `409 approval_stale` before returning any bytes. Preserve draft route behavior for historical and pre-existing drafts.
4. **Connect the Matter UI and verify.** Show permitted actions and reasons for changes or stale evidence. Add an isolated real-stack run with a separate reviewer, viewer and denied account. Review the saved decision and exported bytes in Chromium.

The existing work-product resolver checks whether pinned bytes are readable. Approval needs to detect an updated cited document head or text generation and a changed selected rule even while the historical references remain readable. A different document upload and an unrelated rule change must leave the approval valid. Any report that uses earlier inputs should continue to name them in history.

## Evidence capture verification

Candidate `11a4fce` saves a backend-owned dependency snapshot in the same transaction as the notice report. The transaction checks the input draft revision, selected rule fingerprint, cited versions, file and text identities, and current document heads. An authorized reader sees an evidence warning when those dependencies change or become unavailable. The report remains readable with its original wording when Matter access permits. Older reports created before evidence capture require regeneration to enter review.

On December 17, 2026, 27 isolated integration checks passed after upgrading the schema from `69bc0c7`. The run verified idempotent report save, inaccessible snapshot storage, a stale snapshot rejected before creating a draft, and exact-version evidence checks. Unrelated uploads and unrelated rule edits kept the evidence current. A selected rule edit, cited document head change and unavailable indexed text made it stale. Production Chromium verified the warning and the unchanged report text. The API build, 171 targeted API tests, 21 migration-ledger tests, web and browser type checks, targeted lint and repository checks passed. The production build reported the existing DOCX editor dependency warning.

## Revision review

Candidate `82cf37b` records submissions, changes requests, approvals and evidence invalidations in a backend-owned history. An editor submits the current saved revision. The designated reviewer checks its exact dependencies and can record a decision after submission. The server locks the relevant access and evidence records while checking the expected review event and current revision. Retrying the same decision preserves the original event.

When an editor saves a successor whose source pins and dependencies still match, the server carries that snapshot forward and starts a separate draft review. Other successors remain ordinary drafts and need a new notice review before submission. A material change to a cited dependency records an invalidation on an approved revision. Restoring the input leaves the invalidation in history and requires a fresh decision.

On December 17, 2026, candidate `14e14a3` passed 27 isolated integration checks after upgrading from `ef9f559`. The only working-tree change during this run was this plan's documentation. Production Chromium exercised reviewer designation, submission, a saved changes request, a corrected successor, approval, and visible invalidation after a playbook edit using three distinct accounts. The API tests also verified denial of self-approval, unassigned or downgraded reviewers and historical revisions, as well as idempotent replay and explicit reapproval after evidence returns. The browser rerun waited for the recorded changes request before refreshing the author's view. The production build reported the existing DOCX editor dependency warning. The API build, 192 targeted API and migration tests, 210 project web tests, scoped lint, type checks and repository checks passed.

## Approved DOCX verification

Candidate `f2a949e` adds **Export approved DOCX** for users with current read access to the Matter and its cited sources. The server renders the exact current approved version, including the reviewer, approval date, decision ID, scoped limitations and evidence fingerprint. After rendering, it rechecks access, reviewer designation and role, the current revision, decision and dependency snapshot. It records the result and the file's SHA-256 before beginning the response. Replacing or removing the reviewer designation creates an invalidation event and a new decision is required. Ordinary draft exports retain their watermark.

On December 17, 2026, the clean candidate passed 28 integration checks after upgrading from `97f14be`, including production Linux Chromium. The browser downloaded both the approved and watermarked draft DOCX copies of the same saved revision and verified that invalidation removed the approved export action. The API verified the approved file's digest against the export record, rejection of superseded approvals, live reviewer access, and preservation after unrelated uploads and rule changes. A test-only database barrier paused real export requests after rendering. A selected rule change returned `409 approval_stale` and revoking the downloader's Matter access returned `404`. Both responses withheld file bytes and created no export record. The API build, 193 API and migration tests, 214 web tests, type checks, scoped lint and repository checks passed. The production build reported the existing DOCX editor dependency warning.

## Test and review

| Scenario | Required evidence |
| --- | --- |
| Editor submits the contract report, reviewer requests changes, editor saves a successor, and reviewer approves it. | Decision history shows the two revisions, distinct actors and times. Approved DOCX matches the approved report, source identities and evidence limitations. |
| Viewer or editor without a reviewer grant tries to approve. An unrelated account attempts access. | Insufficient reviewer permissions return a refusal. An unrelated account receives no report or evidence details. |
| An unrelated document is uploaded or an unrelated playbook rule is edited. | The previously approved revision remains exportable with the same reviewed content. |
| A cited version, its indexed evidence, the selected rule or the current report revision changes. | Preserve the historical review record and block reuse. A fresh approval is bound to the new evidence and revision. |
| Relevant evidence changes after rendering but before finalization. | Approved export returns `409 approval_stale` without file bytes. Deterministically coordinate the change and the finalization attempt in the isolated stack. |
| Access or reviewer designation is revoked before finalization. | Revoked access blocks delivery and later retrieval. Prior export records remain attributable to the original decision. |
| The report predates structured evidence records. | The draft remains readable with its existing controls. The approved path prompts regeneration with verifiable evidence. |
