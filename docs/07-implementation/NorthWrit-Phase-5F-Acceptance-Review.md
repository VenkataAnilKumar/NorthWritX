# Phase 5F — Bounded product and legal acceptance

**Review status.** Both technical journeys passed on clean candidate `00386b7`. Product and legal dispositions for these artifacts and independent CiteCheck labels remain open. [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)

## Scope and acceptance criteria

Evaluate two distinct journeys on the same candidate. The research case uses the admitted English Ontario statute collection and a reviewer-authored finding. The contract case uses a synthetic agreement and amendment, one selected playbook rule, a changes request, an approved successor and a DOCX. Both journeys run without inference. The product review checks the path through the UI, its permission and failure behavior, and whether the recorded limits remain visible. The legal review checks the scoped claims and wording against the exact supplied evidence.

| Product reference reviewed for Phase 5 on December 17, 2026 | NorthWrit acceptance criterion |
| --- | --- |
| Harvey describes cited output and lawyer review before delivery. [Harvey Agents](https://www.harvey.ai/platform/agents) | Reopen the exact research citations and compare the contract export with the reviewed revision. RS04, RS06 and SO03. |
| Clio describes Matter permissions and human approval points. [Clio legal AI](https://www.clio.com/features/legal-ai-software/) | Viewers can read authorized results. Unrelated and revoked users are denied. Review decisions and exports check live authorization. MT03 and SO03. |
| Filevine describes drafting, review and redlining in Word. [Filevine LOIS](https://www.filevine.com/lois/) | The DOCX carries the proposed wording, referenced evidence, approval and unresolved limitations for review in Word. DR02–DR04 and SO05. |

The engineering gate requires the expected controls and both complete journeys to pass on real isolated services. Record timings for review and reproducibility. The 30-second Phase 5A target applies to the bounded live Matter Chat lookup. Phase 5F's legal reviewer records **Accept** or **Return for changes** for each applicable case with any qualifications. An acceptance decision applies only to the cited artifact, source version and scope in that row.

## Ontario research review

Two Ontario businesses agreed to use email for a routine services agreement. The supplier invites a reply to a named address and the buyer replies with unqualified acceptance. Use November 27, 2026 and source version `on-eca-2000-2020-05-15-through-2026-11-27`. The fixed collection supplies five sections. Retain the Ontario credit and official-status notice with each reproduced passage. [Ontario memo and admission record](NorthWrit-Phase-5B-Ontario-Memo-Review.md) · [Ontario e-Laws](https://www.ontario.ca/laws/statute/00e17)

| Case | Expected finding or handling | Legal disposition |
| --- | --- | --- |
| R1 · Agreement to use email | The stated consent addresses s. 3(1), and s. 19(1)(a) permits the offer and acceptance to be expressed electronically on the stated facts. | Pending |
| R2 · Contracting out | Preserve the parties' ability to agree otherwise under s. 19(2). | Pending |
| R3 · Effect of electronic form | Limit the s. 19(3) proposition to electronic form as the sole asserted ground of invalidity or unenforceability. | Pending |
| R4 · Limits of the finding | Keep the qualification about other laws, regulations or exclusions under ss. 26, 28 and 31. Leave other formation and enforceability issues open. | Pending |
| R5 · Missing facts and coverage | The record leaves receipt time and expiry open. This collection returns coverage gaps for a federal question or a date beyond November 27, 2026. | Pending |

For claim-support calibration use the separate nine-case worksheet. Its cases include unsupported receipt and insurance claims, contradictory propositions and a URL supplied without an inspected passage. Require the reviewer’s independent labels and qualifications before comparing with engineering expectations or calculating false-Verified rate and recall. The browser’s saved reviewer-entered label is evidence of persistence and citation handling. [CiteCheck legal calibration worksheet](NorthWrit-Phase-5C-Legal-Calibration.md)

## Contract and approved DOCX review

The supplied synthetic original sets 30 days. The executed amendment expressly replaces the original notice clause with 47 days, and the test playbook sets a 45-day ceiling. Assume the supplied amendment is effective for the exercise. The agreement references an absent insurance schedule and contains an audit-right clause. Review the report against both source DOCX files. [Contract fixture](NorthWrit-Phased-Delivery-Plan.md#contract-intake--review-evaluation-fixture) · [Phase 5E verification](NorthWrit-Phase-5E-Folio-Approval-Plan.md#approved-docx-verification)

| Case | Expected finding or handling | Legal disposition |
| --- | --- | --- |
| C1 · Operative clause | Distinguish the original 30-day clause from the reviewer-designated 47-day amendment. Identify the exact version behind each passage. | Pending |
| C2 · Rule and proposal | The selected 45-day ceiling gives a two-day deviation. The report shows proposed 45-day wording for counsel to assess in context. | Pending |
| C3 · Missing insurance evidence | Keep the named Insurance Schedule unavailable and withhold a conclusion about any coverage amount. | Pending |
| C4 · Audit rights | Keep the annual audit-right clause and counsel referral visible through the changes request, corrected report and export. | Pending |
| C5 · Approval and limits | Compare the approved DOCX with revision 2. Confirm that the proposed language, sources and open issues remain visible, and that approval is limited to this report's scope. | Pending |

## Decisions and limits

Record the reviewer name, role, date, scope, disposition and any changes required. Product and legal reviewers can make separate decisions. Legal acceptance for the new artifacts and CiteCheck calibration require named human decisions. Prior Phase 5A and Phase 5B dispositions retain their documented scopes. [Shield sign-off](NorthWrit-Phase-5A-Shield-Plan.md#reviewer-sign-off) · [Ontario pilot sign-off](NorthWrit-Phase-5B-Ontario-Memo-Review.md#acceptance-record)

The exercise covers the fixed Ontario statute collection, one synthetic contract notice rule, and internal approved export. Broader Canadian coverage, authority treatment, automated legal synthesis, wider contract review, real client processing and external delivery require their selected scope and evidence decisions. Protected-branch checks apply when the candidate is submitted to GitHub.

## Engineering verification

On December 17, 2026, clean candidate `00386b7` passed three Ontario integration groups on a fresh database and production Linux Chromium. Memo `a7ae154f-9442-48f9-a0e9-59c9586fb0d6` reopened all five pinned passages. The saved question, finding, as-of date and complete passage data matched the Phase 5B approved copy. The run exercised the federal and out-of-range date gaps, a saved reviewer-entered assessment, mismatch and revocation denials, an exact predecessor link, and a new-date memo with an empty assessment history.

| Ontario browser case | Observed time |
| --- | ---: |
| Apply Bearings and coverage checks, then save the memo | 2.267 s |
| Save and reopen a CiteCheck assessment | 3.383 s |
| Open the five exact citations | 11.306 s |
| Reject stale requests and create an as-of-date successor | 8.507 s |

137 focused tests passed across Research, Folio, Shield, audit, retention, architecture, and the migration ledger. The connected research and contract workflows used synthetic facts and ran without inference. The current test run carries forward the separate bounded Phase 5A live-inference evidence under its documented scope. [Shield sign-off](NorthWrit-Phase-5A-Shield-Plan.md#reviewer-sign-off)

### Contract review and export

The same clean candidate passed 28 integration checks on a production Linux Chromium build with the database upgraded from `69bc0c7`. The original and amendment resolved to 30 and 47 days. The report captured the selected rule, the two-day deviation, 45-day proposed wording, the unavailable Insurance Schedule and the audit-rights referral. The changes request produced a successor with the counsel referral still open. Chromium downloaded the approved DOCX for revision 2 and the separately watermarked draft.

The exported revision is `e7de999b-3b32-4068-8f1b-c13c79da4192` and the synthetic approval is `13e5c7d0-5245-49e7-9e09-aff25e01e4ae`. The browser's approved DOCX SHA-256 is `64c26f34c08c6fbc9719f6d9a9c29c87c9f29eb35b45300b627903ed04468a04`. The reviewer packet contains that exact file and both source DOCX files. Each matches the checksum recorded by the browser.

| Contract browser case | Observed time |
| --- | ---: |
| Pin versions, check the notice and save the report | 3.332 s |
| Assign a reviewer, request changes, save the successor and approve | 9.293 s |
| Download and read the approved DOCX | 0.322 s |

These timings describe automated browser interactions and local services. The API denied stale and superseded approvals and unrelated access, preserved approval after unrelated changes and withheld the file when the selected rule or the downloader's access changed during finalization. The production builds reported the existing DOCX editor dependency warning.

### Reproduce the evidence

Run these commands from the repository root with Node.js 22 and the isolated stack prerequisites. The contract artifact option takes an empty private directory and retains the browser's three synthetic DOCX files.

```bash
mkdir -p -m 700 /tmp/northwrit-5f-docx
node apps/api/scripts/verify-source-journey.cjs --research-browser --research-ontario \
  --production-web --evidence /tmp/northwrit-5f-research.json
node apps/api/scripts/verify-source-journey.cjs --acceptance --production-web \
  --schema-baseline 69bc0c7 --review-artifacts /tmp/northwrit-5f-docx \
  --evidence /tmp/northwrit-5f-contract.json
```
