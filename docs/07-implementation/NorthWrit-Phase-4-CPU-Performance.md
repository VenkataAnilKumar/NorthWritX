# Phase 4 local AI response time

Measured November 27, 2026 against `1074061`.

This benchmark measures the wait for an associate asking a question about two selected matter documents. Earlier CPU runs took 284–353 seconds to complete the missing-fee question. One earlier run spent about 244 seconds evaluating the initial prompt. [Model reliability record](NorthWrit-Phase-4-Model-Reliability.md)

## Method

The test used the normal matter chat endpoint on a disposable NorthWrit stack and a separate Ollama service running `qwen2.5:3b` on four CPUs with a 16,384-token context. Both trials attached the same synthetic agreement and amendment in fresh chats and used the same question about an unspecified early termination fee. The runner unloaded the model between trials and set the same temperature, token cap, and deadlines in both. The two trials used the same filesystem cache. They ran sequentially, with the selected-text trial first.

In the first trial, the local test proxy removed function schemas from the inference request after NorthWrit resolved, read, and checked access to both versions. The comparison trial kept the application's ordinary tool set. The definition of a correct answer was the same in both trials. Both exact versions must be covered and the answer must report that the supplied documents do not specify an amount. A claim that no fee is payable fails this check. The test also checked that a foreign or revoked user is denied and that an unavailable selection stops before inference. [Ollama chat API](https://docs.ollama.com/api/chat) · [Ollama context length](https://docs.ollama.com/context-length)

Both runs used temperature 0, an output cap of 360 tokens per provider step, a 420-second server turn deadline, and a 450-second client deadline. The provider silence limits were 420 seconds before the first chunk and 90 seconds between chunks. These settings were scoped to the disposable test.

## Results

| Measure | Ordinary request | Selected text without tool schemas |
| --- | ---: | ---: |
| Function schemas on the initial request | 17 | 0 |
| Initial prompt tokens | 8,200 | 4,679 |
| Initial prompt processing | 237 s | 115 s |
| First visible answer text | 264 s | 126 s |
| Completed response | 350 s | 204 s |
| Missing-fee answer | Correct | Correct |

Both requests supplied the same two selected document versions. The ordinary response used two document-search calls. Removing the schemas reduced initial prompt size by 43% and completed-response time by 42%. Both answers correctly reported that the documents specify no fee amount. Both added unrelated notice-period detail, and the selected-text answer also echoed unparsed citation JSON. Neither answer ended with a verified citation. All three access checks passed. Cleanup removed only the run-owned resources.

This is one pair of cold model runs on one CPU configuration. A 204-second answer still exceeds an interactive wait. The test leaves the application's tool configuration unchanged. Any production change to the tools offered for selected-document questions needs a separate comparison with repeated citation-positive questions, missing evidence, and requests that legitimately need other matter tools. The Phase 4 performance and reliability gates remain open.

The citation-rendering follow-up replayed the original model output and verified that NorthWrit now hides its JSON while preserving the answer text that follows. [Citation replay verification](NorthWrit-Phase-4-Ollama-Verification.md#citation-arrays-followed-by-an-answer)
