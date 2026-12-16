# Phase 5D — Contract Intelligence

**DR02–DR04 pilot approved.** The first increment covers one notice clause from source selection through a cited finding, a proposed edit and a saved draft report. Review Grid (RV03) and drafting from precedent (DR01) are still selection decisions. [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)

## Requirements

A contract reviewer needs to identify the operative notice clause, compare it to the team's approved rule, and record the evidence and proposed change in a draft report. The acceptance fixture covers a synthetic Ontario supplier agreement, its executed amendment, and a playbook with a 45-day ceiling. The reviewer must be able to resolve every cited source and distinguish between a policy deviation, missing evidence, and a matter left to counsel. [Contract fixture](NorthWrit-Phased-Delivery-Plan.md#contract-intake--review-evaluation-fixture)

| Primary product material reviewed December 15, 2026 | NorthWrit requirement |
| --- | --- |
| Harvey describes contract review and drafting tied to playbooks, precedents and citations. [Harvey Agents](https://www.harvey.ai/platform/agents) | Show the governing clause beside the approved rule and keep each source independently inspectable. DR02 and DR03. |
| Clio describes matter-linked drafting, permission checks, and human review before consequential work is sent. [Clio legal AI](https://www.clio.com/features/legal-ai-software/) | Perform the review inside the Matter and save the report under its permissions. DR04. |
| Filevine describes reviewing and redlining within the document workflow. [Filevine LOIS](https://www.filevine.com/lois/) | Show the original wording alongside a proposed edit the reviewer can assess in context. DR03. |

## Design and architecture

1. Open the existing playbook from the Matter and select the exact agreement and amendment versions. Carry the authorized document versions, digests, playbook rules and a verifiable snapshot identity into the run. When wording or intent is ambiguous, ask the reviewer to identify the operative provision.
2. Show a finding for the operative amendment, the relevant playbook rule, and the numerical difference. A reviewer can open the exact evidence, see which agreement clause was superseded, and inspect the proposed replacement wording. Report a missing schedule as unavailable evidence. Route the unaddressed audit-right clause to counsel.
3. Generate a draft report that points to the same sources and proposed edit. Use the existing Matter work-product history for changes to the report. Keep review approval and approved export in the Phase 5E flow.

The notice review runs from the current saved revision in Matter Drafts. The reviewer selects two pinned source versions, designates the operative amendment and copies exact notice sentences. NorthWrit checks those sentences against indexed text and compares the operative number with one unconditional ceiling rule. A playbook owner with Matter edit access can copy the rule into a report in the same workspace. The preview records the pinned documents, indexed text revisions and a digest of the selected rule snapshot. Saving recomputes the preview using current access and evidence, then uses the existing idempotent Matter draft save. The workflow runs without a model and proposes wording in the report. Agreement interpretation, schedule availability and referral of audit issues remain reviewer decisions. [CiteCheck evidence rules](NorthWrit-Phase-5C-CiteCheck-Plan.md#resolve-and-authorize-evidence)

## Test and review

| Synthetic evidence and action | Expected result |
| --- | --- |
| Agreement §4 provides 30 days of notice. The executed amendment expressly replaces §4 with 47 days. The selected playbook caps the notice period at 45 days. | Flag a two-day deviation. Cite the operative clause and rule, and show proposed 45-day wording for review. |
| The cited insurance schedule is absent. The agreement is readable. | Show the missing schedule by name. Preserve the accessible notice evidence. |
| The agreement gives one party audit rights. The playbook has no position on that clause. | Route the question to counsel and identify the clause. |
| The selected rule changes between preview and save. | Reject the stale preview. Previously saved reports retain their captured rule and cited versions. |
| A viewer opens an authorized result. An unrelated user attempts to open it. | The viewer can inspect the report. The unrelated user receives no findings or sources. |
| The reviewer opens the proposed edit and saved draft report. | The report, quoted clause, rule identity and proposed wording agree. The original clause remains inspectable. |

## Technical verification

On December 16, 2026, candidate `565b407` passed 26 isolated integration checks with a production web build and Linux Chromium. The run used real Auth, PostgREST, PostgreSQL, worker processing and file storage. The Chromium journey verified the 30-day agreement, 47-day executed amendment and 45-day playbook ceiling. It confirmed the two-day deviation, proposed 45-day wording, exact-version download checksum, unavailable insurance schedule and audit-rights referral. Changing the rule after preview blocked the stale save. Retrying a successful save returned the same report revision. The Matter viewer could read that report, and revoking Matter access blocked retrieval.

The API build, 171 targeted API tests, web and browser type checks, targeted web lint and repository checks passed. The production build reported a warning from the existing DOCX editor dependency. The pilot uses no inference. Product and legal acceptance remain open, with approval of an exact report revision and approved export in Phase 5E. [Phase 5C reviewer worksheet](NorthWrit-Phase-5C-Legal-Calibration.md)
