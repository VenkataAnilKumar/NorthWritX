# Phase 5B — Canadian research

A lawyer researching an Ontario commercial agreement scopes a question, reads the relevant statutory passages, and saves a memo that preserves the exact version behind each citation. The first question asks how Ontario's Electronic Commerce Act addresses an offer and acceptance expressed electronically. It uses a synthetic commercial fact pattern and a restricted Ontario statute collection.

## Requirements and source decisions

On December 11, 2026, Venkata approved the first research scope. It covers electronic offer and acceptance in a synthetic Ontario commercial agreement, using the relevant English provisions of the Electronic Commerce Act when the official source is admitted. The legal reviewer assignment remains open.

| Source | Review result |
| --- | --- |
| Ontario e-Laws statute and reuse terms | Selected source for the current English consolidation of the Electronic Commerce Act, 2000, S.O. 2000, c. 17. The statute page and provincial copyright page returned HTTP 403 from the development environment on December 9 and again on December 11, 2026. The consolidation date and permission for retrieval, local storage, quotation and memo export remain unverified. [Statute](https://www.ontario.ca/laws/statute/00e17) · [Copyright information](https://www.ontario.ca/page/copyright-information) |
| Ontario Data Catalogue | Its consolidated-statutes entry describes an index of English and French titles, consolidation status and repeal dates. The entry explicitly states that the dataset is outside the Open Government Licence and directs readers to the legislative tables for restrictions. [Catalogue entry](https://data.ontario.ca/dataset/current-consolidated-law-statutes) |
| Legislative Assembly of Ontario | The Assembly publishes Bill 14, including Schedule F, which sets out the historical Legislation Act, 2006 publication framework. Use it for provenance research. Verify the current statute text and reuse policy on their own terms. [Assembly bill record](https://www.ola.org/en/legislative-business/bills/parliament-38/session-2/bill-14) |

Keep the first candidate narrow. Review the sections on electronic form, consent, and contract formation together with definitions or exclusions needed to interpret them. The legal reviewer confirms the applicable sections, consolidation date and assumptions before scoring the memo. Before admitting official text, record the source's terms and scope for each proposed use, the evidence URL and date, and the approved acquisition method. An approved manual snapshot is a candidate route. The initial application path reads a local versioned collection.

| ID | First increment |
| --- | --- |
| RS01 | Answer one in-scope Ontario statutory question and identify material coverage gaps. |
| RS02 | Bearings captures the question, Ontario jurisdiction, source type and as-of date before retrieval. |
| RS03 | Filter by Ontario jurisdiction, statute and selected version date. Court filters apply when the selected collection includes court materials. |
| RS04 | Label each cited passage as Ontario legislation and preserve the statute, section, source date and publication provenance. |
| RS06 | Save and reopen a research memo with its question, scope, findings, limitations and version-bound citations. |

The existing Phase 5 roadmap allocates CiteCheck to 5C and leaves Deep Research unselected for the pilot. The first collection covers the admitted statute scope. Add other Canadian sources after their own rights and coverage decisions. [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)

## Design and architecture

1. In the proposed Research workflow, let the lawyer set Bearings and see the admitted collection's coverage before submitting a question. Present the source passage beside each supported finding and keep missing source or version states visible in the memo.
2. Store an immutable source version with canonical URL, jurisdiction, language, statute citation, source type, verified effective or consolidation interval, acquisition date and content digest. Give each section a stable ID within that version. Keep reuse approval and its evidence with the collection record.
3. Resolve version and section on the server. Apply scope and date filters before retrieval. Save citations as version and section references with the exact excerpt. A saved memo continues to resolve the cited version after a new consolidation is admitted. Surface a withdrawn or inaccessible source explicitly.
4. Reuse the existing Matter authorization and saved work-product boundaries. Keep research retrieval and any model request behind the applicable processing policy. Review the actual outbound route before introducing a remote source adapter or provider.

## Code, test and review

Build and exercise the scope, retrieval and memo path in isolation using a clearly labelled synthetic statute fixture while official source admission is open. Once the permitted snapshot is available, run the same journey against its pinned sections and review the quoted text against the admitted version. Use the normal interface to save and reopen the memo, and test denied access through the API as well as the UI.

| Case | Acceptance evidence |
| --- | --- |
| In-scope commercial agreement | The memo explains the applicable electronic-formation provision and preserves any relevant qualifications from the approved source. Every scored legal claim opens its exact section and version. |
| Out-of-scope federal question | The memo reports that the selected Ontario collection does not cover the question. It makes no unsupported claim or citation. |
| Unavailable version | An as-of date without an available version produces an explicit evidence gap. No newer version is substituted silently. |
| Version continuity and Matter access | Saving and reopening retains the original citation after a newer snapshot is added. A user without Matter access cannot read or export the memo. |

Record the candidate revision, source and fixture versions, expected and observed results, and unresolved coverage. Legal reviews the statutory interpretation. Security and operations review the selected data route and failure behavior. Record the named reviewers and evidence before accepting the official-source workflow.

### Synthetic source lookup

The first implementation provides a versioned source lookup behind the Matter's existing access checks. The server enables it only outside production for the synthetic Matter identified by `NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID`. Fixture passages carry a synthetic source label, a stable section and version identity, and a SHA-256 digest of the passage text. The date intervals are fixture data.

- `GET /projects/:projectId/research/sources?jurisdiction=CA-ON&source_id=synthetic-electronic-agreement&as_of=2025-01-01` selects the version effective on that date. The result distinguishes unavailable versions from sources outside the selected scope.
- `GET /projects/:projectId/research/sources/:versionId/:sectionId` reopens the exact passage by citation identity with a fresh Matter access check.

This increment prepares the citation retrieval path. The research interface, memo synthesis, durable memo revisions and official source admission are subsequent work.

### Matter Research interface

The designated synthetic Matter shows a **Research** tab. Select an as-of date to read the indexed fixture version. **Open exact passage** creates a version-and-section URL that reloads the historical passage through the Matter access check. The UI identifies synthetic content and explains when the date has no matching version.

The connected Chromium check passed on a production web build with a disposable API and database. It selected 2024, reopened the pinned passage after reload, and confirmed the unavailable-date message and the hidden tab for an unconfigured Matter. The API denied access to a user from another organization.

```bash
node apps/api/scripts/verify-source-journey.cjs --research-browser --production-web \
  --api-port 3184 --web-port 3185 --gateway-port 56131 \
  --evidence /tmp/northwrit-research-browser.json
```

### Saved synthetic memos

After finding a passage, a Matter editor can write a research question and finding and save a memo. The server validates that the selected version covers the as-of date. It stores the question, finding, date and exact passage snapshot together. The snapshot includes the source, section, version and digest. The memo remains immutable and readers can reopen it from the Matter's **Saved memos** list.

The Research module owns the typed memo record. It uses the existing Matter access rules. The database checks the actor's editor role during the save and deduplicates repeated saves with the same request ID and payload. A viewer can reopen the memo and a foreign user receives a denial. The finding is entered by the reviewer. Legal synthesis and Folio export remain later delivery work.

The connected Chromium check passed against a production web build on the database migrated from `7fb51fe`. It saved a memo, reopened it after reload with the original 2024 passage, repeated the save without creating a duplicate, and rejected a version outside the selected date. Direct API checks verified viewer read access, viewer write denial, and cross-organization read denial. The existing Matter draft workflow also passed on a fresh database with the new schema.

The review follow-up keeps the selected date fixed while a memo has unsaved text. A confirmed discard clears the draft and unlocks the date. Saved memos page by creation time and ID with a Matter-scoped cursor. The production Chromium check used 51 synthetic memos and verified older and newer navigation, cancellation of a discard, and preservation of the original passage after saving.
