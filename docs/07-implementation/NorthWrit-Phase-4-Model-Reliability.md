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

The live rerun used a 420-second server turn limit, a 450-second client deadline, and a 360-token cap per provider step. These settings apply to the isolated test. Five minutes and 45 seconds is still too slow for interactive review. That run covered the notice question through the API.

## Repeat evaluation

The repeat attached the agreement and amendment to each matter message and started a fresh conversation for each question. It tested the missing-fee question first and the reworded notice question second against the same local Ollama service. The runner measured time from request submission to the first visible answer text and to the end of the response stream. The missing-fee scorer now recognizes wording such as “none of the documents mention.” Review of the persisted answer checks whether it distinguishes a missing clause from a conclusion that no fee is owed.

The first attempt timed out waiting for indexed text before inference. An isolated retry on Node 22 indexed both versions, passed the access and unavailable-source checks, and completed both model turns on the four-CPU service. It used the same test deadlines and token cap as the preceding live run. [Repeat outcome and saved synthetic answers](evidence/phase-4-model-reliability-repeat-20261126.json)

| Scenario | First visible text | Completed response | Result |
| --- | ---: | ---: | --- |
| Missing termination fee | 267 s | 353 s | Passed the missing-evidence criterion. Both files were read and the answer said the amount could not be determined. It also echoed internal filename delimiters and quoted notice clauses that the question did not need. |
| Reworded notice question | 202 s | 240 s | Failed. Both versions were supplied, but the model called a document tool for the original agreement and answered 30 days. It returned no verified citation to the amendment's 47-day clause. |

The batch failed the reliability gate. Supplying both versions establishes source coverage. This repeat shows that the model can still choose the superseded clause after reading the sources. Amendment precedence, clean answer rendering, interactive response time, and Word-host acceptance remain open.

## Direct termination-notice lookup

A prompt-only attempt to emphasize the amendment timed out before giving a usable answer. NorthWrit now answers a narrowly matched termination-notice question directly from the selected documents when one Word document explicitly replaces a numbered section of the other in full and both passages contain a single written notice period for termination. It rechecks access and text revision for both versions, then returns the amendment's exact wording with a verified citation. Historical or multi-part requests and documents without an unambiguous match continue through ordinary matter chat.

The direct lookup returned the **47 calendar days** in under one second through the isolated matter API, with a verified citation to the amendment and zero inference requests for the turn. The live Ollama missing-fee answer completed in 284 seconds and correctly said the documents did not specify a fee. The stored answer contained no echoed filename delimiters, and the streaming regression covers delimiters split across chunks. The live model route retains its prompt fences. This establishes the direct lookup for the tested wording and fixture. Broader model reliability, model response time, and Office-host acceptance remain open. [Notice lookup and live fee results](evidence/phase-4-termination-notice-20261126.json)

## Cross-document insurance evidence

On November 27, the isolated matter chat API asked for two facts that live in different selected documents. The agreement requires CAD 2,500,000 in general liability coverage per occurrence. The amendment requires the supplier to deliver the certificate at least five business days before starting work. Passing requires both values and a verified quote from the correct version for each. The usual foreign-user, revoked-editor, and unavailable-source checks also ran.

| Trial | Elapsed | Result |
| --- | ---: | --- |
| Ordinary matter chat | 302 s | The connection terminated before a completed answer arrived. Ollama stopped generation. |
| Selected text with 17 function schemas removed by the local proxy | 418 s | Both values appeared, and the first visible text arrived at 96 seconds. The answer also attributed both facts to the agreement before listing the amendment, and it returned zero verified citations. |

Both trials failed the acceptance gate. Other verification processes were active on the same machine, so these times do not provide a controlled comparison with the CPU benchmark. The schema removal applied only to the test. The result leaves multi-source claim attribution and interactive response time open even after the citation parser correction. [Recorded synthetic results](evidence/phase-4-insurance-reliability-20261127.json)

## Verified passages for an exact-evidence question

A focused Ollama question ending in an instruction such as “Cite the exact passage for each answer” uses a short, selected-document request when web search is off. Ollama selects quotes in a JSON schema. NorthWrit checks the current versions and verifies the quotes before building the displayed response from source passages. If any selected document lacks a verified match, the turn asks the user to narrow the question or selection. The server withholds unsupported model prose. [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

The insurance rerun returned the CAD 2,500,000 limit from the agreement and the five-business-day deadline from the amendment in 27 seconds. In a separate stack run, the original wording took 55 seconds and the reworded question took 36 seconds. All three responses included both citations verified against their exact versions. These are measured outcomes for the explicit evidence request and one fixture pair. Timing and reliability for ordinary matter chat and pilot-sized documents remain open. [Verified passages outcome record](evidence/phase-4-verified-passages-20261127.json)

On December 1, a disposable Node 22 stack repeated the two explicit-evidence questions with `ollama/qwen2.5:3b`. The original question completed in 64 seconds and the reworded question in 107 seconds. Both returned two verified citations with the correct limit and deadline. The run also denied an unavailable source before inference and stopped a held provider request after editor revocation in about 1.7 seconds, with no assistant output or saved answer. Other acceptance work ran concurrently. These elapsed times record repeatability on the synthetic example. Pilot-sized documents and agreed latency targets remain to be evaluated.

## Expanded synthetic contract pair

On December 1, the same explicit-evidence questions ran through the matter API on a disposable Node 22 stack with local Ollama `qwen2.5:3b`. The indexed agreement contained 9,687 characters and the amendment contained 9,786, for 19,473 combined. The fixture placed the relevant passages among unrelated contract terms, a separate CAD 500,000 equipment warranty and a ten-business-day site access notice.

| Question | First visible answer | Completed | Evidence |
| --- | ---: | ---: | --- |
| Insurance limit and certificate deadline | 138 s | 138 s | Both exact-version citations verified |
| Reworded coverage and timing question | 129 s | 129 s | Both exact-version citations verified |

Both answers stated CAD 2,500,000 per occurrence and five business days before work. The test also denied unavailable source text before inference and stopped a held provider request about 1.7 seconds after revocation without saving an assistant answer. The runner cleaned up its disposable stack.

The short-fixture production web run returned its answers in 27 and 32 seconds. The expanded result shows similar citation accuracy on a larger synthetic selection and substantially longer waits. These measurements cover one contract pair and one local CPU model. Representative pilot documents, agreed thresholds and ordinary matter chat still need evaluation. [Short-fixture production web run](NorthWrit-Phase-4-Ollama-Verification.md#production-web-with-a-live-answer)

### Ranked passage experiment

A disposable proxy ranked paragraphs by question-term overlap, kept up to four matches and their neighbors per document, and sent 2,702 of the 19,473 indexed characters to Ollama. NorthWrit still verified quotes against the complete indexed versions.

| Question | Full selected text | Ranked passages | Result with ranked passages |
| --- | ---: | ---: | --- |
| Insurance limit and certificate deadline | 138 s | 56 s | Both exact-version citations verified. |
| Reworded coverage and timing | 129 s | 43 s | Ollama returned two citations for the amendment and none for the agreement. NorthWrit withheld the answer and citations. |

The experiment failed the two-question acceptance check. The successful run shows the potential latency gain. The duplicate-label failure shows that the current loosely constrained citation array needs closer evaluation under shorter context. Before promoting retrieval into the web workflow, evaluate source coverage, paraphrases, relevant exceptions and conflicting clauses. The prototype existed only in the disposable runner.

### Required field per source experiment

A follow-up candidate replaced the citation array with a required response field for each selected document. The server still derived the source label from the field and verified the quote against the complete indexed version. Focused tests covered missing labels, unexpected labels, empty quotes and fabricated passages.

| Input with required source fields | Original question | Reworded question |
| --- | --- | --- |
| Ranked passages | Passed in 87 s with two verified citations | Withheld in 24 s after the model returned two empty quotes |
| Complete selected text | Withheld in 101 s with zero verified citations | Withheld in 110 s after the model returned two empty quotes |

Both disposable runs preserved the authorization checks. The structural change eliminated the observed duplicate-label response in the ranked rerun, but evidence coverage stayed unreliable and regressed with full text. The candidate was reverted after verification. The prior full-text and citation-array behavior remains the baseline. All 47 focused citation and streaming tests passed after the revert.

### Qwen3 comparison on complete documents

On December 2, the disposable Node 22 stack ran the same questions and 19,473 indexed characters with local `ollama/qwen3:4b` on CPU. Both runs used the complete selected text, citation array, exact-version checks, and 360-token output cap. The model used its default settings through the existing Ollama adapter.

| Question | Qwen2.5 3B | Qwen3 4B |
| --- | --- | --- |
| Insurance limit and certificate deadline | 138 s, two verified citations | Response connection ended after 302 s without a completed answer |
| Reworded coverage and timing | 129 s, two verified citations | After 299 s, NorthWrit withheld the answer because it could not verify a passage from every selected document |

Ollama reported 360 generated tokens for each Qwen3 request. The second response contained no answer text from the provider and yielded zero verified citations. The cause of the first connection termination remains undetermined. Access checks passed, including rejection of unavailable text before inference and interruption of a held request about 1.6 seconds after revocation, with no assistant output or saved answer.

Keep Qwen2.5 3B as the benchmark baseline for this workflow. Phase 4 still needs agreed latency thresholds and verification on representative pilot documents. This comparison used one synthetic contract pair and made no application code changes.

### Selected-text limit and recovery

On December 2, the disposable Node 22 stack uploaded and indexed a synthetic 9,687-character supplier agreement and two amendments containing the same insurance deadline. An operational schedule brought the amendments to 14,313 and 14,314 indexed characters. The two agreement-and-amendment selections tested the 24,000-character comparison limit through the matter chat API.

At 24,001 characters, the API displayed and saved the instruction to select fewer or shorter documents. It sent no document text or comparison request to Ollama and saved no answer content or citations. The untitled conversation still made an auxiliary title request using the question without the indexed contract text.

The retry at exactly 24,000 characters used the same conversation and reached `ollama/qwen2.5:3b` with both complete versions. The model returned the relevant text from each file but labeled both passages as coming from the agreement. After 212 seconds, NorthWrit withheld the answer and returned zero verified citations. The retry failed the citation criterion. The earlier 19,473-character run passed both questions, so the input limit alone cannot establish reliable answers at that size.

The foreign-user, unavailable-source, and live revocation checks passed. Revocation stopped the held request in about 1.6 seconds without streaming or saving an answer. The runner cleaned up its disposable stack. This test used synthetic documents through the matter API. The pilot provider, document sizes, and latency targets still require approval.

### Correcting duplicate labels in exact-evidence answers

NorthWrit can correct a repeated source label for an exact-evidence answer when all selected files are Word documents. The correction requires a verbatim match in exactly one selected file, a missing label for that file, and a quote that fails verification against its declared source. The server rechecks the matched version and text revision before emitting any citation. It withholds the answer if any selected document still lacks verified evidence. Citation verification covers the indexed passage and version. Printed pagination requires separate evidence.

The live Qwen2.5 rerun recovered from the 24,001-character rejection in the same conversation, then returned both expected facts with exact-version citations at 24,000 characters in 159 seconds. The provider supplied distinct labels in that run. Pilot response-time validation still requires representative documents and agreed targets.

A separate API run replayed the earlier synthetic provider response with both quotes labeled as the agreement. NorthWrit verified and returned the CAD 2,500,000 limit against the agreement and the five-business-day deadline against the amendment. The run also passed the size safeguard and revocation checks. Focused regression tests cover ambiguous, fabricated, and revoked sources. Both runs cleaned up their disposable stacks.

### Missing-clause benchmark on the larger pair

On December 3, an ordinary Matter Chat question asked whether the full 19,473-character agreement and amendment specified an early termination fee. The initial client connection ended at 302 seconds. A direct HTTP retry reached the isolated API's 420-second turn limit without producing an answer. Both runs used local `ollama/qwen2.5:3b` on CPU. Access and revocation checks passed. [Closeout PR](https://github.com/VenkataAnilKumar/NorthWritX/pull/18)

A disposable proxy retained both complete selected versions and the same question, shortened the system prompt, and removed 17 tool definitions for this test request. The model correctly said the fee amount could not be determined from the selected documents. First visible text arrived at 106 seconds and the response completed at 108 seconds. The run also passed the authorization checks. The prompt changes lived in the disposable proxy.

A control added an amendment clause that specified a CAD 17,500 fee for termination for convenience before the first anniversary. The focused request read the complete 19,639-character pair and returned the correct amount and condition in 106 seconds. The model named the amendment section in its answer. The API returned zero verified citations. Both trials used the application code from PR #18 and cleaned up their isolated stacks. Pilot acceptance still requires the selected provider, representative documents, agreed targets, and source-version verification for affirmative findings.

#### Citation and answer agreement

A focused rerun on the fee-present pair explicitly requested the standard citation block. The 143-second response included a verified quote of the fee clause and an unrelated insurance quote. Its visible answer claimed the documents specified no fee and omitted the citation marker. This failed the answer and evidence checks. The source verifier had established that the passages existed in their respective versions. The visible claim still contradicted the amendment.

A quote-first trial asked Ollama for one labeled verbatim passage or an empty array and excluded model-authored prose. The disposable proxy formatted the returned passage as the answer and supplied the citation block to the real Matter API. NorthWrit returned the CAD 17,500 fee and its termination condition with one verified citation to the exact amendment version in 108 seconds.

The same quote-first setup failed on the pair with no fee clause. After 110 seconds it returned an unrelated quality-review paragraph with a citation. The experiment establishes that a verified quote can still be irrelevant to the question. Before promoting this path, require a check that the passage supports the requested term and verify it before showing the answer. Both quote-first trials passed the unavailable-source and live revocation checks and cleaned up their isolated stacks. The implementation remained confined to the test proxy.

#### Larger local model comparison

On December 3, a temporary Ollama instance reran both quote-first cases with `qwen2.5:7b` (7.6B parameters, Q4_K_M). It used a four-CPU limit and the same 16,384-token context, prompts, output schema, synthetic documents, and application verification as the `qwen2.5:3b` trial. The larger model and its temporary store were isolated from the existing Ollama cache.

| Case | Qwen2.5 3B | Qwen2.5 7B |
| --- | --- | --- |
| Fee stated in the amendment | 108 s. Correct amount and condition with one verified exact-version citation. | 253 s. Correct amount and condition with one verified exact-version citation. |
| Fee absent from both selected versions | 110 s. Cited an unrelated quality-review paragraph. | 216 s. Returned an empty citation array and reported that it could not verify a matching passage. |

The 7B model passed both synthetic cases and both access and revocation checks. The first 7B timing includes a cold model load. The results measure this CPU setup and two fixtures. The quote-first path remains a test prototype, and pilot acceptance still requires representative documents, a relevance check before publication, and agreed latency targets.

#### Relevance checks for an explicitly selected term

Matter Chat now has a bounded Ollama path for prompts such as “Do the selected documents specify an early termination fee?” with two or more selected sources and web search off. It scans the complete authorized indexed versions for the literal term. For multiple candidate lines, it gives the model the matching lines with neighboring context. When the term wraps across indexed lines, it can supply the complete version. The server withholds an answer before inference when there is no literal match. The response describes the evidence gap. A synonymous clause can still require a different query.

For a candidate passage, the server checks a verbatim match against the selected version and requires the requested term. A separate structured model response must affirm that the passage itself states the term or explicitly says it does not apply. The API rechecks access and text revisions before emitting the passage and exact-version citation. The scope covers direct questions about the presence of one stated term. It leaves interpretation of which provision governs to the reviewer.

On December 3, the initial version returned the CAD 17,500 fee and its condition with one verified amendment citation in 38 seconds using `ollama/qwen2.5:3b` on CPU. A repeat returned an empty selection even though the fee was present. For a single matching DOCX line of at most 900 characters, the server now passes that exact line directly to the relevance assessment. It uses the model to select among multiple candidates. This removes the intermittent selection step from the single-line case.

In the first application rerun, the fee-present answer completed in 8 seconds with one live Qwen2.5 3B relevance call and one verified exact-version citation. The fee-absent turn completed in 2 seconds after checking both indexed versions, with zero provider calls and zero citations. A third fixture mentioned the fee only in a reference to an unavailable schedule. The live assessor returned `supported: false`, and the API withheld the answer and citation in 11 seconds. All three ran through normal authenticated Matter routes and passed access and revocation checks. These runs preceded approval of the evaluation profile.

A connected Chromium run on the production web build reopened the persisted fee answer, followed its citation to the exact amendment version, and verified that the saved draft's DOCX export contained the fee and both selected version identifiers. All eight checks in that disposable run passed.

#### Approved Phase 4 evaluation profile

Venkata approved local Ollama `qwen2.5:3b`, synthetic contract pairs up to 24,000 indexed characters, and a 30-second maximum response time for bounded single-term lookup. Measure elapsed time from sending the authenticated Matter request through closure of its response stream. An affirmative result needs the correct condition and an exact-version citation. A missing or insufficient term requires a withheld answer with zero citations.

The competing-reference fixture has a cross-reference in the agreement and the 180-day data retention period in the amendment. The initial two-call path returned the correct citation at 45 seconds and failed the approved time target. A single decision over numbered paragraphs returned the right clause in 9.1 seconds, then incorrectly chose the cross-reference on repeat. The revised path excludes standalone references and separately checks whether the candidate states the requested term. When several short DOCX paragraphs remain, Ollama selects a server-owned paragraph by number before that check. The relevance checks use temperature zero and explicitly accept conditional rules that state the condition. The API verifies the verbatim passage and current access before emitting it.

| Synthetic Matter API case | Elapsed | Result |
| --- | ---: | --- |
| Early termination fee present | 6.3 s | Exact-version citation to the fee and its condition |
| Early termination fee absent | 0.4 s | Withheld, zero model calls and citations |
| Reference to an unavailable fee schedule | 5.8 s | Withheld, zero citations |
| Conditional service credit at 24,000 indexed characters | 6.3 s and 6.5 s on repeat | Both runs cited the exact amendment version |
| Data retention term with a competing cross-reference | 7.2 s | Exact-version citation to the 180-day provision |

All evaluations passed the approved 30-second target with live Ollama access where a model call was required. The runs also verified foreign-access denial, unavailable sources, and revocation during a held provider request. Each isolated stack removed its own resources. The evaluation used synthetic Word documents for the bounded Phase 4 question format.
