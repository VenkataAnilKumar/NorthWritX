# Phase 5C — CiteCheck and evidence continuity

**Status.** Proposed first increment and calibration cases. Phase 5B closed the bounded Ontario memo pilot. Phase 5C starts with the saved memo's passages and the existing synthetic contract fixture. [Phase 5B acceptance](NorthWrit-Phase-5B-Ontario-Memo-Review.md#acceptance-record) · [Evidence contract](NorthWrit-Phase-2C-Experience-AI-Evidence-Contracts.md#evidence-and-citecheck-contract)

## Requirements

A Matter reviewer needs to tell whether a particular finding is supported by the exact text it cites, and whether the source is still available and current for that finding. The first increment serves RS05. It starts from a saved Ontario research memo and adds continuity cases from the contract fixture. Authority treatment and citator coverage remain under deferred RS10. [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)

| Source reviewed December 12, 2026 | Implication for NorthWrit |
| --- | --- |
| Harvey describes citations behind claims and source links for review. [Harvey Agents](https://www.harvey.ai/platform/agents) | Put the passage and the exact claim in one review view. Allow the reviewer to open the original citation by version and section. |
| Clio describes citation verification in Vincent as part of legal research. [Clio legal AI](https://www.clio.com/features/legal-ai-software/) | Show the claim-support result and the material behind it. Keep the first collection within the approved statute and synthetic materials. |
| Filevine discusses fake citations, quotes and rulings in AI-assisted research and drafting. Its dedicated LOIS research page returned HTTP 403 in this environment. [Filevine](https://www.filevine.com/) · [LOIS legal research](https://www.filevine.com/lois/legal-research/) | Include plausible-looking wrong citations and unsupported claims in acceptance. |

## Design

Open CiteCheck from the saved memo. Show the individual claim, the cited passage, the exact version and the reviewer’s rationale together. Use plain language to distinguish an unavailable passage from an accessible passage that fails to support the claim. Ask the reviewer to resolve compound claims into individually checkable statements when they differ in support.

| State | Rule |
| --- | --- |
| Verified | The inspected passage supports the full scoped claim, including any material conditions. |
| Unverified | Support has yet to be established. Use for a missing citation, an unreviewed accessible passage, or an inspected passage that leaves the claim open. |
| Contradicted | An inspected passage directly conflicts with the asserted claim. Show the conflicting text. |
| Unavailable | An identified source or passage cannot be inspected because it is missing, inaccessible, withdrawn, or fails the version or digest check. |

Track current evidence separately from the historical assessment. For example, a 30-day term can be verified against the original agreement and later marked superseded for a current review when an executed amendment replaces it. Loss of access prevents current inspection and hides protected text. It leaves the historical audit record subject to its own access controls.

## Architecture and implementation order

1. Resolve exact citations through the existing Research module using Matter access, source ID, version, section and digest. Recheck access on open and before recording a review. The Assistant's document annotation verifier locates quotes in extracted text. CiteCheck uses quote integrity as an input and requires a separate claim-support decision.
2. Store the assessed claim, assessed memo revision, exact evidence references, assessment state, rationale, actor and time. Use the Matter's editor boundary for writes. A changed claim, selected date or cited dependency requires a new assessment linked to that revision. Retain the original assessment and avoid invalidating it for unrelated uploads.
3. Implement reviewer-led assessment first. The server determines whether evidence can be inspected. A reviewer can record Verified or Contradicted only when the passages required for that assessment can be inspected. Model-assisted suggestions and their evaluation can follow under the approved inference route.
4. Exercise save, reopen, stale evidence and unauthorized access in a real Matter workflow. Preserve the published text notices for the Ontario passages. Keep the saved-memo UI and underlying source retrieval available as the existing Phase 5B entry points.

## Test and review

Use the cases below as calibration candidates. Have a legal reviewer confirm the labels and material conditions before freezing the scored set. The source locators in the Ontario cases refer to the same approved English version used by the Phase 5B memo. The contract scenarios use a synthetic agreement and amendment.

| Case | Claim or action | Supplied evidence | Proposed result |
| --- | --- | --- | --- |
| 01 | The parties can express an offer and acceptance by email on the approved facts. | Electronic Commerce Act, ss. 3(1), 19(1)(a) and 19(2) | Verified within the stated conditions |
| 02 | Electronic form alone is insufficient to invalidate the contract. | Electronic Commerce Act, s. 19(3) | Verified |
| 03 | The amendment sets notice at 47 days. | Executed synthetic amendment | Verified |
| 04 | Section 19 establishes the time at which the reply was received. | Electronic Commerce Act, s. 19 | Unverified |
| 05 | The agreement has a particular insurance minimum. | Agreement references an insurance schedule, with no passage cited for the amount | Unverified |
| 06 | A live statute URL establishes the claim. | URL only | Unverified |
| 07 | Section 19(1) applies even if the parties agree otherwise. | Electronic Commerce Act, s. 19(2) | Contradicted |
| 08 | A contract is invalid solely because it is electronic. | Electronic Commerce Act, s. 19(3) | Contradicted |
| 09 | The operative amended notice period remains 30 days. | Original 30-day term and replacement 47-day amendment | Contradicted for the operative claim |
| 10 | Inspect the stated insurance amount using the missing schedule. | Exact reference to the missing schedule | Unavailable |
| 11 | Reopen an Ontario section with a mismatched digest. | Existing version and section with the wrong digest | Unavailable |
| 12 | Reopen a cited attachment after source access is withdrawn. | Previously pinned version now inaccessible to the reviewer | Unavailable for current inspection |

Keep continuity and permissions as separate checks. Adding the executed amendment marks the original term superseded for a current review while preserving its historical assessment. Adding an unrelated document preserves the current assessment. Editing the finding creates a fresh review requirement. A user without Matter access receives neither a claim assessment nor protected evidence.

For the scored pilot, freeze the reviewed dataset before running any candidate. Report a four-by-four expected-versus-observed count, per-state counts, and false Verified results divided by all results marked Verified. Report a zero denominator as unevaluable. A proposed first-pilot bar is zero false Verified results and correct handling of every access, version and digest case in the frozen set. Exercise and verify all four states in reviewer-led acceptance. Legal review must agree to the scored labels and numeric thresholds before live scoring. Record scope and runtime separately from the quality result.
