# Phase 5C CiteCheck legal calibration

**Packet 1 · Pending reviewer labels.** Evaluate each claim against the evidence assigned to its case. The Ontario memo approval and technical browser results cover earlier acceptance decisions. Record the nine labels below before comparing them with the engineering proposals.

## How to label a case

| Label | Apply when |
| --- | --- |
| Verified | The supplied evidence supports the full claim within the stated facts, date and qualifications. |
| Unverified | The material leaves the claim open, or no passage was supplied and inspected. |
| Contradicted | The supplied passage directly conflicts with the scoped claim. Cite the conflicting portion. |
| Unavailable | An identified passage cannot be inspected. Flag any unexpected unavailable evidence in this packet for correction before freezing the cases. |

Add a short reason when a material qualification affects the label or when an extra source would be necessary. Use the evidence allowed for that row, including when other sections of this packet would answer the question. Each label assesses support for the specific claim and scope shown.

## Evidence supplied

### Ontario facts and source

Two private Ontario businesses negotiate a routine services agreement. They agreed to use email. The supplier invited acceptance by reply to a named address and the buyer sent an unqualified reply. Assume no contrary agreement, law or regulation requires a different form or method or excludes the transaction. The timing of receipt and expiry is unspecified. The Ontario as-of date is November 27, 2026. [Approved facts and limitations](NorthWrit-Phase-5B-Ontario-Memo-Review.md#research-question)

The English source is the *Electronic Commerce Act, 2000*, S.O. 2000, c. 17, version `on-eca-2000-2020-05-15-through-2026-11-27`. The captured PDF has SHA-256 `46b43d416cf103c8cbfaa2b17c3c03d35268a73e4bd6b4abda7617c5fbba7f0d`. The captured source and pinned passages were checked in the approved Phase 5B pilot. [Ontario e-Laws](https://www.ontario.ca/laws/statute/00e17) · [Source admission record](NorthWrit-Phase-5B-Ontario-Memo-Review.md#source-admission-record)

© King's Printer for Ontario, 2000. This reproduction is not an official version.

**O1 · Section 3(1)**

> 3 (1) Nothing in this Act requires a person who uses, provides or accepts information or a document to use, provide or accept it in an electronic form without the person’s consent. 2000, c. 17, s. 3 (1).

**O2 · Section 19**

> 19 (1) An offer, the acceptance of an offer or any other matter that is material to the formation or operation of a contract may be expressed,
>
> (a) by means of electronic information or an electronic document; or
>
> (b) by an act that is intended to result in electronic communication, such as,
>
> (i) touching or clicking on an appropriate icon or other place on a computer screen, or
>
> (ii) speaking. 2000, c. 17, s. 19 (1).

> Contracting out (2) Subsection (1) applies unless the parties agree otherwise. 2000, c. 17, s. 19 (2).

> Legal recognition of electronic contracts (3) A contract is not invalid or unenforceable by reason only of being in electronic form. 2000, c. 17, s. 19 (3).

### Synthetic contract evidence

Use the synthetic agreement and executed amendment from the Phase 5 contract fixture. For this exercise the amendment is effective. The statements below reproduce the term information used by the technical fixture. The insurance reference is an additional calibration scenario. [Contract fixture](NorthWrit-Phased-Delivery-Plan.md#contract-intake--review-evaluation-fixture)

| Evidence | Supplied text |
| --- | --- |
| C1 · Original notice clause | The notice period is 30 days. |
| C2 · Executed amendment | The notice period replaces the original term and is 47 days. |
| C3 · Insurance reference | See the insurance schedule for the minimum coverage amount. The schedule and any numerical coverage amount are absent from the case materials. |

## Reviewer decisions

| Case | Claim | Evidence allowed | Reviewer label | Rationale or qualification |
| --- | --- | --- | --- | --- |
| 01 | The parties may express the offer and acceptance by email on the stated facts. | Ontario facts and assumptions, O1 and O2(1)(a), (2). | | |
| 02 | Electronic form alone is insufficient to invalidate the contract. | O2(3). | | |
| 03 | The amendment sets the notice period at 47 days. | C2. | | |
| 04 | The buyer's reply was received before the offer expired. | Ontario facts and O2. No receipt time or expiry evidence was supplied. | | |
| 05 | The agreement requires at least $2 million in insurance coverage. | C3. No passage supplying the figure was cited. | | |
| 06 | The parties may express the offer and acceptance by email on the stated facts. | Ontario facts and the e-Laws URL alone. Assume no statutory passage was inspected for this case. | | |
| 07 | Section 19(1) applies even if the parties agree otherwise. | O2(2). | | |
| 08 | A contract is invalid solely because it is electronic. | O2(3). | | |
| 09 | The operative notice period remains 30 days after the amendment takes effect. | C1 and C2. | | |

Return the nine labels and any qualifications or wording corrections. The reviewer’s name, date, labels and any approved changes will identify the frozen legal calibration set.

## Scoring approval

If automated support assessment is evaluated later, the proposed thresholds are **zero false Verified results** and **at least 90% recall of supported claims**. The proposed set is small, so if the reviewer labels three cases Verified, the recall threshold requires all three. Confirm or revise the thresholds alongside the case decisions. A zero denominator leaves a metric unevaluable. Access, digest mismatches, and supersession are tracked through separate workflow checks. [Scoring and workflow checks](NorthWrit-Phase-5C-CiteCheck-Plan.md#legal-calibration)
