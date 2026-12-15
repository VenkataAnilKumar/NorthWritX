# Phase 5D — Contract Intelligence

**Product decision pending.** The proposed first increment covers a single contract review from source selection through a cited finding, a proposed edit and a saved draft report. It needs playbook checks and reporting (DR02–DR04). Review Grid (RV03) and drafting from precedent (DR01) are still selection decisions. [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)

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

The current playbook run stores `content_json` and checks the expected version of its review document. The contract fixture adds a dependency on more than one document and needs the exact rule snapshot used by the run. Reuse the existing playbook rule model, authorized source resolution, CiteCheck evidence and Matter draft history. The existing playbook worker can apply edits to an attached document, so the proposed Matter flow needs an explicitly selected proposal mode before using that worker. Verify source authority and version again before returning findings or recording a draft report. [CiteCheck evidence rules](NorthWrit-Phase-5C-CiteCheck-Plan.md#resolve-and-authorize-evidence)

## Test and review

| Synthetic evidence and action | Expected result |
| --- | --- |
| Agreement §4 provides 30 days of notice. The executed amendment expressly replaces §4 with 47 days. The selected playbook caps the notice period at 45 days. | Flag a two-day deviation. Cite the operative clause and rule, and show proposed 45-day wording for review. |
| The cited insurance schedule is absent. The agreement is readable. | Show the missing schedule by name. Preserve the accessible notice evidence. |
| The agreement gives one party audit rights. The playbook has no position on that clause. | Route the question to counsel and identify the clause. |
| The reviewer edits the finding or a cited version changes while review is underway. | Preserve the historical result and surface the need to review the changed finding or evidence. |
| A viewer opens an authorized result. An unrelated user attempts to open it. | The viewer can inspect the report. The unrelated user receives no findings or sources. |
| The reviewer opens the proposed edit and saved draft report. | The report, quoted clause, rule identity and proposed wording agree. The original clause remains inspectable. |

The current Playbooks and Matter Drafts baseline passed 146 targeted API tests. Connect the selected workflow to real persisted sources and verify it with Chromium. If the selected implementation uses an AI provider, run it through the approved route and score source fidelity, amendment precedence, missing-evidence handling and the resulting report separately from the baseline. Record reviewer decisions for Phase 5D and preserve the remaining Phase 5C legal calibration decision. [Phase 5C reviewer worksheet](NorthWrit-Phase-5C-Legal-Calibration.md)
