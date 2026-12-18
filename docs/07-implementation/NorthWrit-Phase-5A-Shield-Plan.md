# Phase 5A — Shield for Matter Chat

**Approved scope.** A contract reviewer selects a synthetic agreement and amendment in Matter Chat and asks for one term. NorthWrit returns the controlling passage with a verified version-specific citation or reports insufficient evidence. The bounded evaluation uses local Ollama Qwen2.5 3B, up to 24,000 indexed characters across both documents, and a 30-second response target. [Phase 4 model evidence](NorthWrit-Phase-4-Model-Reliability.md)

## Requirements and design

Keep the workflow in Matter Chat and use the existing admin audit view for processing decisions. Harvey's security material informs the confidentiality requirement. Clio and Filevine provide references for integrating legal AI into case work. Verify the Ollama service configuration and its actual network destinations during acceptance. [Harvey security](https://www.harvey.ai/security) · [Clio legal AI](https://www.clio.com/features/legal-ai-software/) · [Filevine](https://www.filevine.com/) · [Ollama FAQ](https://docs.ollama.com/faq)

## Implementation order

1. **Trace the entire request.** Follow upload, extraction, indexing, history and memory retrieval, prompt assembly, model and tool calls, queued work, citation checks, persistence and browser delivery. Record each component, destination, data sent, access check and retry path. Include background work initiated after the response. Reuse the existing acceptance harness with two Matters and users with different permissions.
2. **SH01 — Processing Policy.** Scope the profile to a dedicated test organization. Maintain a server-controlled list of eligible Matter, document and immutable version IDs. Resolve the actor from the session. Require current Matter access and eligibility for every selected version and every source of context. Exclude unrelated history and memory. Reject the entire selection before inference if any source is missing, stale, ineligible or inaccessible.
3. **SH02 and SH04 — Model Gateway and Outbound Boundary.** Enforce the approved local endpoint and model at each inference call, including term assessment and retries. At dispatch, deny hosted inference, web search, delegation, connectors and external fallback. Apply equivalent checks to worker jobs or disable those jobs for this profile. Disable Ollama cloud features and observe destinations from the API, worker and Ollama processes during testing. [Chat execution](../../apps/api/src/modules/chat/engine/streaming.ts) · [Provider adapter](../../apps/api/src/lib/llm/providers.ts) · [Tool dispatch](../../apps/api/src/modules/chat/engine/tools/toolDispatcher.ts)
4. **Protect result delivery.** Matter Chat may stream progress while it buffers answer text. Verify quoted passages against the selected versions and recheck access before release. Make persistence conditional on current access and version state. Abort in-flight work when revocation is observed and discard its buffered result. Report missing evidence, access loss and temporary model outages through the existing UI.
5. **SH03 — Shield Log.** Persist an allow or deny decision before dispatch. If that write fails, block the send. Record the execution outcome separately using a request ID and a distinct attempt ID for every retry. Use controlled reason codes, policy revision, actor, Matter, route and timing. Exclude prompts, contract text, credentials and generated text. Show an attempt with a missing terminal event as having an unknown outcome. Restrict viewing to authorized organization administrators. [Existing audit writer](../../apps/api/src/lib/audit.ts)

## Acceptance evidence

| Case | Required observation |
| --- | --- |
| Present and missing terms | Through the web UI, observe real local inference, verify the exact controlling citation or withholding decision, and match the request to its audit events. |
| Mixed selection and cross-Matter context | Combine an approved version with an accessible but unlisted version. Repeat with a foreign Matter, stale version and unrelated chat history. Verify zero inference for invalid selections and absence of unrelated context in allowed synthetic requests. |
| Revocation | Hold inference, revoke access, then release the response. Inspect browser events, persisted history and queued jobs. The revoked user receives zero answer text and the service saves no answer. |
| Blocked destination | Exercise UI and direct API paths, disallowed tools, retries and queued work. Verify zero calls to blocked destinations across API, worker and Ollama, including indexing and post-turn jobs. |
| Failure and audit access | Interrupt Ollama, retry, and simulate an unavailable audit writer. Verify distinct attempt outcomes, zero fallback calls, and zero inference when the decision cannot be recorded. Verify denial for ordinary members and other organizations' administrators. Inspect records for synthetic content or credentials. |
| Performance | Time from browser submission to final cited answer or insufficient-evidence response. Record cold and warm runs separately with fixture size, model version, hardware, elapsed time, outcome and comparison with the proposed 30-second target. |

Run focused API and web tests, type checks, and connected acceptance on fresh and upgraded databases. Review the candidate diff, observe all six required GitHub checks, and attach the revision, results and any exceptions to the acceptance record. Capture destination and timing evidence without recording legal content. Keep the profile scoped to the isolated organization. If a boundary fails, suspend the workflow for that organization while preserving its audit history.

Product reviews the journey, legal reviews citations and withholding, security reviews access and outbound evidence, and operations reviews performance and recovery. One person may cover multiple roles. Record named owners and their Phase 5A decisions alongside the evidence.

## First implementation slice

The API profile is opt-in for a dedicated synthetic organization. Set `NORTHWRIT_SHIELD_ORG_ID` to its organization ID and `NORTHWRIT_SHIELD_MATTER_ID` to its fixture Matter ID. Set `NORTHWRIT_SHIELD_DOCUMENT_VERSIONS` to two comma-separated `document-id:version-id` pairs for the agreement and amendment. Run Ollama on the API host's loopback interface at port 11434 with cloud features disabled. In the Matter Chat model selector choose `ollama/qwen2.5:3b`, attach the two registered documents, and ask “Do the selected documents specify a service credit?”

Matter Chat resolves the permitted versions before opening the turn. The bounded lookup builds its provider input from the current question and selected passages. Connector discovery, title inference and memory scheduling are suppressed for these turns. Each model send uses the pinned loopback destination, checks access, and writes its decision before dispatch. The transport outcome records HTTP response receipt. Legal result acceptance relies on the separate citation and persistence checks.

This slice covers the Matter Chat turn. End-to-end outbound controls for ingestion and workers, enforcement on other surfaces, and atomic access and version checks at persistence remain broader engineering work.

## Live verification

The disposable stack exercised real sign-in, DOCX upload and indexing, Matter access checks, local Ollama, audit persistence, and saved assistant turns. A foreign user and an approved/unlisted mixed selection were denied before inference. The two service-credit runs cited the exact amendment version. The missing-term lookup saved an insufficient-evidence answer with zero citations and zero provider calls.

| API case | Elapsed | Verified citations | Model sends |
| --- | ---: | ---: | ---: |
| Cold service credit | 28.520 s | 1 | 2 |
| Warm service credit | 14.799 s | 1 | 2 |
| Missing term | 0.561 s | 0 | 0 |

The timing runs used Ollama 0.40.16 with Qwen2.5 3B on a four-CPU test container and small synthetic DOCX files. All three met the proposed 30-second API target. The result establishes behavior for this fixture at commit `cabdcb0`, with the acceptance runner added locally. The follow-up runs below cover in-flight revocation, upgraded database behavior, audit visibility, and provider recovery.

Chromium also signed in, attached both documents from the Matter explorer, submitted the live lookup through the local Next.js development server, and displayed the verified citation after reload. The associated audit trail recorded the local model response. The follow-up run below repeats this workflow on the production build.

With the local Ollama model already available and cloud features disabled, reproduce the isolated API and Chromium checks from the repository root. The evidence JSON records checks and timings without credentials.

```bash
node apps/api/scripts/verify-source-journey.cjs --shield-live --shield-browser \
  --api-port 3184 --web-port 3185 --gateway-port 56131 \
  --evidence /tmp/northwrit-shield-evidence.json
```

### Production web and in-flight revocation check

Chromium passed the synthetic agreement and amendment workflow against `next build` and `next start`, with a live Ollama response and the verified citation still visible after reload. The production run used an isolated fresh database.

The revocation case closed the turn stream 1.773 seconds after revocation started. The held provider connection was aborted after one request. There were zero answer frames, zero saved assistant rows, and zero queued memory jobs for the turn. The Shield log linked the allow decision to the failed transport outcome.

The production candidate's warm API lookups took 26.100 and 14.746 seconds. It withheld the missing term in 0.420 seconds. A cold API lookup on the same candidate took 36.055 seconds and exceeded the proposed 30-second target. Keep cold-start performance open.


Start a dedicated local Ollama instance on `127.0.0.1:11437` with the same cached model and cloud features disabled. The runner owns port 11434 for this check. It forwards the positive cases to Ollama on port 11437. In the revocation case it holds one request open without producing model output. The check grants an organization member editor access to the private Matter, waits for the provider request, revokes that grant through the API, and verifies the disconnected provider request, empty answer stream, and absence of a saved assistant answer or memory job. The cancellation case uses a deterministic transport fixture.

```bash
node apps/api/scripts/verify-source-journey.cjs --shield-live --shield-browser \
  --shield-revocation --production-web --api-port 3184 --web-port 3185 \
  --gateway-port 56131 --evidence /tmp/northwrit-shield-production-evidence.json
```

### Cold-start follow-up

The bounded lookup now recognizes a standalone statement that a term is defined in the amendment as a reference. This leaves the operative clause for a single model relevance check. The exact citation, current source versions, and Matter access checks still apply. A regression case preserves passages with operative text after the reference.

Two isolated API runs used the same synthetic agreement and amendment with local Ollama 0.40.16 and Qwen2.5 3B. The model was absent from Ollama's loaded-model list before each cold request. Each service-credit answer cited the exact amendment version and recorded one allowed send. The missing-term case made zero model calls on both runs.

| Run | Cold lookup | Warm lookup |
| --- | ---: | ---: |
| 1 | 22.776 s | 5.745 s |
| 2 | 20.566 s | 6.085 s |

Both cold results met the 30-second API target for this fixture. Larger documents and additional contract patterns need separate timing evidence.

### Near-limit contract fixture

The isolated API runner indexed 23,479 characters across two synthetic DOCX files. The larger fixture included unrelated clauses, a service credit defined in the amendment, a missing term, and conflicting CAD renewal fees under the same condition.

| Case | Elapsed | Model sends | Verified citations |
| --- | ---: | ---: | ---: |
| Cold service credit | 26.649 s | 1 | 1 |
| Warm service credit | 6.569 s | 1 | 1 |
| Missing term | 0.710 s | 0 | 0 |
| Conflicting renewal fees | 0.486 s | 0 | 0 |

The first run selected one of the conflicting fees. The follow-up adds a server check for differing CAD or USD amounts in otherwise matching complete clauses. Shield now withholds the answer before inference in that case. Equal values with different decimal formatting and different conditions do not trigger this check. Broader conflict and precedence handling requires evidence beyond this fixture.

Run the isolated API check with Ollama listening on loopback port 11434.

```bash
node apps/api/scripts/verify-source-journey.cjs --shield-live --shield-large-fixture \
  --api-port 3184 --gateway-port 56131 --evidence /tmp/northwrit-shield-large.json
```

### Database-upgrade verification

Use the same schema baseline as the required Matter upgrade check, `7fb51fe`. The isolated runner inserts a legacy Matter before migrations and verifies that its reference and practice values survive. It sets up the synthetic Shield fixture after applying the pending migrations. This covers the supported database upgrade path and Shield behavior on the migrated schema.

The production Chromium workflow passed on candidate `d8df32b`. The legacy Matter retained its reference and practice values. The two synthetic DOCX files indexed to 23,479 characters. The cold and warm service-credit lookups took 23.548 and 6.185 seconds, each with one model call and one verified amendment citation. The missing-term and conflicting-fee cases withheld the answer before inference. A foreign user and a mixed approved/unapproved selection were also denied before inference.

The in-flight revocation check closed the turn in 1.255 seconds with one aborted provider attempt, zero answer frames, zero saved assistant rows, and zero memory jobs. Chromium reloaded the persisted citation from a successful live turn on the migrated schema. The runner removed its disposable resources.

Start the dedicated local Ollama instance on port 11437 as described above. Run the upgrade, near-limit API cases, held-connection revocation check, and production Chromium workflow together.

```bash
node apps/api/scripts/verify-source-journey.cjs --schema-baseline 7fb51fe \
  --shield-live --shield-large-fixture --shield-revocation --shield-browser --production-web \
  --api-port 3184 --web-port 3185 --gateway-port 56131 \
  --evidence /tmp/northwrit-shield-upgrade.json
```

### Shield audit access

The live run verified that the Matter's organization owner could read a Shield decision through the organization audit endpoint. An administrator from another organization and an ordinary member of the Matter's organization were denied. The member's own decision and transport outcome were also excluded from personal activity. The same personal query serves CSV exports, and a regression test covers export. Audit-write failure and denied destinations are verified by focused transport tests.


### Provider disconnect and recovery

The isolated runner disconnected the approved loopback transport during a Shield inference request. The API returned a retry message after one outbound attempt. The failed turn streamed no answer text and saved no assistant row. After the transport was restored, an explicit retry in the same conversation used live Ollama and saved one answer with the verified amendment citation. The audit log linked the failed request and successful retry to distinct request and attempt IDs. Both decisions recorded the local Ollama route.

The `--shield-revocation` runner option exercises this case alongside the held-connection revocation check. The disconnect is injected at the loopback test proxy. Recovery uses the live local model.

### Reviewer sign-off

On December 9, 2026, Venkata approved the bounded Matter Chat Shield scope for product, legal, security, and operations based on the evidence through candidate `11d4b7a`. The approval covers the opt-in synthetic contract lookup using local Ollama Qwen2.5 3B, verified amendment citations, bounded withholding cases, access revocation, audit visibility, and recovery after a provider disconnect on the tested paths.

GitHub reports that all six required checks passed on the Phase 5A merge `e3e6bd6`. Broader privacy and operations controls, real client data, hosted inference, and Canadian legal-source processing require their own evidence and decisions. [Merge checks](https://github.com/VenkataAnilKumar/NorthWritX/commit/e3e6bd6c70c5db9ab91619363b4430248f307694/checks) · [Phase 5 acceptance register](NorthWrit-Phased-Delivery-Plan.md#phase-5-acceptance-register)
