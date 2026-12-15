# Phase 5C — CiteCheck and evidence continuity

**Status.** Reviewer-led CiteCheck is implemented for saved Ontario memos and saved contract drafts. Matter Drafts records explicit replacement links between contract sources on adjacent revisions and flags historical assessments that depend on a superseded source. Legal calibration remains open. [Phase 5B acceptance](NorthWrit-Phase-5B-Ontario-Memo-Review.md#acceptance-record) · [Evidence contract](NorthWrit-Phase-2C-Experience-AI-Evidence-Contracts.md#evidence-and-citecheck-contract)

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

Track current evidence separately from the historical assessment. An assessment can retain its historical result while its evidence is superseded or unavailable for the current review. Apply current source permissions when presenting either view.

## Architecture and implementation order

### Resolve and authorize evidence

Bind each reference to its source kind, source ID, immutable version, passage locator and digest. Use Research for the permitted Ontario collection and the existing authorized exact-version document resolver for attachments. Match the digest on the server. Use the Assistant's quote locator to help identify text and have the reviewer assess claim support. Preserve the Ontario reproduction notices on authorized passages.

Recheck Matter access and exact source access on every memo, assessment and passage read before serializing protected text. Saved snapshots remain within the same authorization boundary. A user with Matter access but without access to a referenced source sees **Unavailable** and a generic reason, with the protected excerpt, restricted metadata and any rationale quoting that source withheld. A user without Matter access receives no memo or assessment. When an open view learns about revocation through refresh or a rejected save, clear the affected evidence from that view.

At assessment save, require Matter editor access and validate the exact revision and all evidence links the assessment relies on. Bind the final write to the authorization and dependency versions observed during validation. A revocation or dependency change before commit rejects the stale save and preserves the last assessment. Exercise this race in a disposable Matter test.

### Record changes and assess claims

Use the immutable Phase 5B memo ID as the initial revision. A substantive change to a claim, its date or its evidence creates a successor revision with an explicit predecessor reference. Record the prior and replacement evidence references when an authorized reviewer confirms that an executed amendment supersedes a cited term. In the fixture, the reviewer links the 47-day amendment to the original 30-day clause before marking the current assessment stale. Uploads alone leave the assessment in place.

Record the affected claim, memo revision, exact evidence references, assessment state, rationale, actor and time. Apply the dependency change and current-review status together, retain the historical assessment and require a fresh assessment for the successor. A reviewer can record Verified or Contradicted only when the required passages are inspectable. Start with reviewer-led save and reopen through the existing Matter entry point. Model-assisted suggestions can follow under an approved inference route.

### Ontario implementation boundary

The first increment runs in the existing designated Ontario pilot Matter. CiteCheck records a literal claim from an immutable memo, the reviewer's rationale and any selected exact passages from that memo. Owners and editors can add assessments. Readers can reopen the history. The API verifies references against both the saved snapshot and the authorized Ontario collection. If an existing assessment's evidence stops resolving, its historical state is retained while claim, rationale and references are withheld from the CiteCheck result. The database rechecks the actor's Matter role and keeps retrying the same request idempotent. Document-source permissions, supersession and predecessor-linked revisions belong to the next increment.

On December 12, 2026, a clean `7be5673` candidate passed Chromium on the production web build with the isolated database upgraded from `7fb51fe`. The reviewer recorded a section 19(2) assessment with exact evidence, reopened it after reload and replayed the save without duplication. The workflow rejected a mismatched digest. API checks confirmed viewer read access, viewer write denial and cross-organization denial. The focused API suite passed 53 tests, including redaction of an unavailable assessment. This technical run used assessment `ca541f4d-863f-49f2-88f1-39a79546a1e1` in a disposable Matter. Legal calibration and the full continuity suite remain open.

The review follow-up passed on clean `f42a335` with the database upgraded from `7be5673`. Reopening an assessment citation called the exact-passage API with the pinned digest. A rejected save reloaded the memo and history. Assessment `5faaf042-41a2-4d2c-b3f2-db13924bc20f` retained the complete section 19(2) sentence around the selected excerpt. In the concurrency test, an editor's save waited on the memo row while the owner's revocation committed. The save was denied, and the database retained only the original assessment. The focused API suite passed 55 tests, including redaction of mismatched memo passages and context recovery for older assessments.

```bash
node apps/api/scripts/verify-source-journey.cjs --research-browser --research-ontario --production-web \
  --schema-baseline 7fb51fe --api-port 3184 --web-port 3185 --gateway-port 56131 \
  --evidence /tmp/northwrit-ontario-citecheck.json
```

## Test and review

### Contract source continuity increment

A Matter editor can open **Review source replacements** on a saved draft revision. The previous source must be present on the immediate predecessor and absent from the selected revision. The replacement must be new to the selected revision. The editor records why it supersedes the previously cited source. History retains the link on the exact revision where it was recorded. A locator edit or an unrelated upload leaves the record untouched.

Draft revisions already store immutable source identities and an explicit predecessor. The replacement record pairs references from those two revisions without copying evidence text. Reads and writes resolve both source lists through the existing authorized version and digest resolver. The transaction restricts new writes to owners or editors on the current revision. A matching retry returns the existing decision. A competing replacement requires a new revision. If an exact source becomes unavailable, the review withholds the source lists and links.

### Contract claim CiteCheck

From a saved Matter draft, open **Review contract claims**. A reviewer records a claim from the exact draft text, a rationale and, for Verified or Contradicted, one exact excerpt from a pinned source. The saved context preserves the sentence around the claim. The API checks the excerpt against authorized indexed text while matching the file digest and text generation. An absent or unready index cannot establish support.

The historical assessment stays attached to its own revision. An explicit replacement on a successor marks the earlier assessment's evidence superseded. Assessor decisions do not carry forward to a new revision. If the evidence no longer resolves, the assessment history withholds the claim, rationale, source reference and excerpt while exposing the historical label as unavailable evidence. Contract assessment uses one cited passage per entry for this increment. Legal calibration remains open.

On December 15, 2026, 21 connected checks passed from clean candidate `4eaf782` against a production Chromium build and a database upgraded from `d86e6df`. The real API rejected a fabricated quote, reopened the legitimate decision, retained its original state after supersession, and withheld the passage after the source digest changed. Chromium saved and reopened the 47-day claim and showed its historical status after a new revision was saved. The focused API suite passed 72 tests.

The December 15, 2026 isolated run passed 21 checks from clean `7773128`, upgrading the database from `a049919`. Chromium recorded the 47-day amendment as a replacement for the original 30-day source, reopened the record on its historical revision, and confirmed that a viewer could read it and could not record changes. API checks covered idempotent replay, a conflicting attempted rewrite, separate successor history, and an unavailable prior version after a digest change.

### Legal calibration

Have a legal reviewer confirm the provisional labels and material conditions before freezing the scored claims. Use the approved English Ontario snapshot and the synthetic agreement and amendment. A missing or inadequate citation leaves the claim Unverified when no identified passage failed an access or integrity check.

Packet 1 is ready for independent review. It contains the case wording, supplied excerpts and a blank response table. Record reviewer decisions before reconciling them with the engineering labels below. [Legal calibration worksheet](NorthWrit-Phase-5C-Legal-Calibration.md)

| Case | Claim or action | Supplied evidence | Proposed result |
| --- | --- | --- | --- |
| 01 | The parties can express an offer and acceptance by email on the approved facts. | Electronic Commerce Act, ss. 3(1), 19(1)(a) and 19(2) | Verified within the stated conditions |
| 02 | Electronic form alone is insufficient to invalidate the contract. | Electronic Commerce Act, s. 19(3) | Verified |
| 03 | The amendment sets notice at 47 days. | Executed synthetic amendment | Verified |
| 04 | The buyer's reply was received before the offer expired. | Electronic Commerce Act, s. 19, with no receipt or expiry evidence | Unverified |
| 05 | The agreement has a particular insurance minimum. | Agreement references an insurance schedule, with no passage cited for the amount | Unverified |
| 06 | The parties can express offer and acceptance by email on the approved facts. | Statute URL without an inspected passage | Unverified |
| 07 | Section 19(1) applies even if the parties agree otherwise. | Electronic Commerce Act, s. 19(2) | Contradicted |
| 08 | A contract is invalid solely because it is electronic. | Electronic Commerce Act, s. 19(3) | Contradicted |
| 09 | The operative amended notice period remains 30 days. | Original 30-day term and replacement 47-day amendment | Contradicted for the operative claim |

The engineering dry run agreed with the proposed labels across all nine cases. For case 01, the consent, contracting-out and applicable-law assumptions are material. Case 02 concerns electronic form as the sole ground of invalidity. For case 03, the fixture stipulates that the amendment has taken effect. Cases 04–06 lack evidence of timely receipt, the specified insurance amount and the inspected statutory text, respectively. Sections 19(2) and 19(3) directly contradict cases 07 and 08. For case 09, the executed amendment replaces the original 30-day clause with 47 days. These are provisional engineering judgments. Independent legal labels are pending.

Report expected versus observed labels by case and by state. For later automated support assessment, report false Verified results divided by all observed Verified results and supported-claim recall as correctly Verified claims divided by all reviewer-labelled Verified claims. Count a wrong label or abstention on a supported claim as missed. An automated **Unavailable** response on inspectable evidence is a wrong label. A zero denominator makes that metric unevaluable and leaves the gate open. Propose zero false Verified results and at least 90% supported-claim recall, which requires all three supported cases in this starter set. Legal review must approve the frozen set and thresholds before live scoring.

### Workflow acceptance

Score the following checks separately from the legal calibration. Exercise all four states through the reviewer-led workflow and record pass or fail for each required behavior.

| Case | Action | Required outcome |
| --- | --- | --- |
| 10 | Inspect the cited but missing insurance schedule. | Unavailable. The existing agreement stays accessible. |
| 11 | Reopen an Ontario section with a mismatched version or digest. | Unavailable. The UI shows no substitute passage. |
| 12 | Revoke access to a cited attachment while the reviewer has the memo open. | Refresh with Matter access yields Unavailable for the revoked evidence. Memo, citation and assessment endpoints withhold the affected text and metadata. |
| 13 | Revoke source access or change a dependency between validation and assessment commit. | Reject the stale save without a new assessment. Reopening preserves the historical result within current access limits. |
| 14 | Upload the amendment, save a successor draft and explicitly link the amendment as a replacement for the cited 30-day clause. | Upload alone preserves the result. Saving creates the predecessor-linked revision. Recording the link marks the earlier evidence superseded and preserves its historical assessment. |
| 15 | Upload an unrelated document or change a claim or its as-of date. | Unrelated upload preserves the current result. Changing a claim or date creates a successor that needs review. |
| 16 | Open or save with viewer access, then repeat with no Matter access. | Viewer can read authorized evidence and cannot save. A user without Matter access receives no assessment or source data. |

The isolated API run on clean `3cd8e48` passed 15 checks against a database upgraded from `d86e6df`. It verified that an unrelated upload preserved the current assessment, a new draft revision started with no inherited assessments, a viewer could read the authorized claim and excerpt but could not save, and Matter revocation hid the review. The run also verified persistence of Contradicted with the 47-day amendment and Unverified without a passage. The test supplied the assessment labels.

The isolated API run on clean `0d2f536` passed 16 checks. The owner removed one cited document while the viewer retained Matter access. The draft and claim review withheld the removed source's metadata and excerpt, preserved the historical assessment label, and kept the other source visible with its original position. Direct file access to the removed source was denied.

| Cases | Evidence status |
| --- | --- |
| 11, 14, 16 | Verified by exact-citation digest checks, contract supersession and the viewer and revocation run. |
| 12 | Verified for removal of a cited document while Matter access remains. The fixture removes the document for all Matter users. |
| 13 | Verified. Ontario rejects an in-flight save after editor revocation. Contract CiteCheck rejects an in-flight save when the cited source's index becomes unavailable. |
| 15 | Verified. An unrelated upload preserves an existing assessment. Contract and date-scoped research successors start with fresh assessment histories. |
| 10 | Verified. The reviewer recorded the named Insurance Schedule as unavailable while the original agreement and the other reviewable assessment remained accessible. |

The isolated production Chromium run from clean `e877a1a` passed 25 checks against a database upgraded from `b166e3c`. It recorded the named schedule through the contract review panel and displayed its unavailable status. The API rejected a Verified decision without a passage and refused to mix a named missing source with a pinned excerpt. Repeating the same request preserved one record, and downloading the original agreement returned the original bytes. The focused API suite passed 72 tests.

Clean candidate `99bb7c9` passed 18 isolated contract checks and three connected Ontario Chromium groups against databases upgraded from `69b3c76`. In the contract race, a test transaction held the indexed source row and committed an unavailable state while the assessment save was blocked. The save returned a conflict, created no assessment and left the historical decision in place. In Research, the editor used **Start memo for a new as-of date** to save a November 26 successor to the November 27 memo. The successor reopened its predecessor and started with no assessments. The predecessor still showed its original decision. The API rejected same-date and missing-predecessor requests. All 72 focused API tests passed.
