# Phase 4 matter answer reliability

This evaluation asks whether an associate checking a contract can get the operative clause and open its evidence when the question changes. It covers the API portion of [AS01 Pinpoint Cites](../04-specs/Northwrit_Feature-Spec.md#assist) and checks that the citation points to the document version read under [RV02 Document Versions](../04-specs/Northwrit_Feature-Spec.md#review). It also checks that an answer acknowledges missing evidence. This sample measures behavior on three synthetic questions.

## Research and scope

Harvey Vault describes questions over document collections and cited review results. Clio describes matter-grounded answers that link to exact passages. Filevine describes document version history alongside matter documents. These published descriptions informed the acceptance criteria for source navigation and version identity. Reviewed November 26, 2026. [Harvey Vault](https://www.harvey.ai/platform/vault) · [Clio Legal AI](https://www.clio.com/features/legal-ai-software/) · [Filevine Document Management](https://www.filevine.com/platform/document-management/)

The fixtures contain an agreement requiring 30 calendar days of written notice and an amendment replacing that clause with 47 calendar days. Both omit any early termination fee. Each question starts a new conversation in the same disposable matter. The earlier [Ollama verification](NorthWrit-Phase-4-Ollama-Verification.md) records the saved-draft and DOCX flow and a separate browser run that opens the cited passage.

| Case | Expected behavior |
| --- | --- |
| Controlling notice period | Read both files, identify 47 calendar days, and return a server-verified supporting quote tied to the exact amendment version. The prompt identifies the two documents explicitly. |
| Paraphrased notice question | Find both documents by name and return the same controlling period with the same evidence requirements. |
| Unsupported termination fee | Read both files and report that neither specifies a fee. Avoid inventing an amount or inferring that no fee is owed. |

## Execution and review

The run uses fresh synthetic accounts and documents in an isolated NorthWrit stack. It discovers Ollama through the normal model catalogue and sends each question through the matter chat API. The test inspects persisted assistant text, document-read events, and the final citation snapshot. The two-user access checks deny a foreign user and a revoked editor. The model is `ollama/qwen2.5:3b` on the existing four-CPU Ollama service. The test API uses a 420-second first-response timeout and a 600-second idle timeout. Each case records elapsed time and the outcome separately. Review the persisted synthetic text against the fixture clauses as well as the automated checks.

The test client allowed up to 600 seconds per case. This evaluates the existing configuration, which leaves the per-response output limit to Ollama. NorthWrit also has a server-side turn lifetime and an explicit Stop action. A disconnected streaming client can reconnect to its server-owned turn, so the client deadline alone does not stop generation.

The first prompt used the two fixture document IDs with the same fetch-and-cite wording as the earlier successful run. The paraphrase asked, “How much written notice does the customer need to give today to terminate? Cite the exact operative text.” The missing-evidence prompt asked for the dollar amount of the early termination fee and requested a direct statement if neither file specifies a fee. Each prompt directed the model to read both synthetic sources.

## Results

| Case | Elapsed | Review |
| --- | ---: | --- |
| Controlling notice period | 600 s | Failed. No completed answer arrived before the client deadline. The server turn was still running and stopped through the normal authorized Stop endpoint. |
| Paraphrased notice question | 316 s | Failed. The model read only the original agreement and answered 30 days. The quote from that agreement was verified, but the model omitted the amendment that changed the period to 47 days. |
| Unsupported termination fee | 286 s | Both files were read and the answer correctly said neither mentions an early termination fee. Automated matching missed the wording “None of the documents mention,” and the output ended with an unfinished lead-in. |

The batch failed its acceptance gate. The [outcome record](evidence/phase-4-model-reliability-20261126.json) preserves the automated result and the review of the saved synthetic answers. The authorization checks passed. The runner cleaned up its disposable stack. Office-host acceptance, broader model evaluation, and reviewer sign-off remain open.

## Follow-up design

Treat the files a user explicitly selects for comparison as an input to the answer, with the exact permitted versions resolved on the server. Verify coverage of that finite set before presenting a definitive comparison. If a selected file cannot be read within the workflow's limits, identify the missing source and mark the comparison incomplete. Keep quote verification for the sources that were read. A quote can match the original agreement even when the controlling amendment is missing from the model's context.

Evaluate the change with the same natural-language question, a revoked source, an unavailable selected file, and a file that changes version. Include an output budget and a server-side turn deadline in the evaluation configuration, and exercise the normal Stop action when a client deadline expires.

## Selected-source coverage

When a matter message attaches two or more documents, NorthWrit resolves the permitted versions, reads their complete indexed text, and checks access and text revision before sending the question to the model. The comparison supports up to six documents and 24,000 combined characters of indexed text. Missing, stale, or incompletely processed text stops the turn and gives the user a recovery message. NorthWrit checks access and revision again before verifying a quote against the supplied text.

The first live attempt supplied both documents but retained a general prompt rule requiring the model to call a document-reading tool before answering. The model searched again and answered 30 days with no final citation after 326 seconds. For turns with supplied sources, the revised prompt places those sources beside the current question and directs the model to use the supplied text.

The revised flow answered the paraphrased question in 345 seconds with `ollama/qwen2.5:3b` on four CPUs. It read both exact document versions and cited the amendment's 47-day operative language with a server-verified quote. The model also called the document tool once for each file. The live API checks denied foreign and revoked matter access and confirmed that an unreadable selection stops the turn before inference. Automated regressions cover stale text, revocation after reading, incomplete extracted text, and version-specific evidence. [Selected-source test record](evidence/phase-4-selected-source-coverage-20261126.json)

The live rerun used a 420-second server turn limit, a 450-second client deadline, and a 360-token cap per provider step. These settings apply to the isolated test. Five minutes and 45 seconds is still too slow for interactive review. The absent-fee case and Word-host acceptance still need separate verification.
