# Phase 4 client verification

Verification ran on November 27, 2026 against `ca36888`. The scope is the selected matter citation and draft export workflow in the Electron shell, plus Word task-pane regression checks.

## Windows browser acceptance

Venkata deferred this test to Phase 7 client validation. Use the following procedure for that milestone when a Windows host is available. [Client validation milestone](NorthWrit-Phased-Delivery-Plan.md#phase-7--pilot-validation-and-release-preparation-planned)

Run the connected matter workflow from a supported browser on Windows against a reachable test instance with disposable data. Record the Windows build, browser and version, candidate commit, and test instance. Use separate browser profiles for a matter owner and a second synthetic account.

1. As owner, upload a synthetic agreement and amendment. Wait for processing, select the amendment’s exact version, and open its supporting passage.
2. Save a draft with that source, revise it, compare revisions, and export the selected revision. Open the DOCX and check its text and source reference against the selected revision.
3. Edit the draft and wait for **Recovery saved**. Navigate Back and Forward, recover the copy if prompted, and compare the text. Repeat after a fresh sign-in to confirm persistence.
4. Give the second account viewer access. Confirm it can read and export, while a save fails. Revoke its access and confirm both the draft and previously issued source link are denied. Confirm the owner can still retrieve the source.

Capture pass or fail for each step and preserve synthetic evidence. The connected Linux Chromium run passed 21 acceptance checks on fresh and upgraded databases. On December 1, 35 focused web tests passed for the matter workspace, drafts and recovery. Web and browser-suite type checks passed. On December 1, Microsoft Edge 158.0.4370.45 on Linux passed all 21 checks against a fresh disposable stack on candidate `d019353`, including the connected browser workflow. The run cleaned up its disposable services. Windows-host evidence is pending. [Connected acceptance](NorthWrit-Phase-4E-Acceptance-Verification.md)

### Run the connected workflow with a Windows browser

Start the Playwright browser server from the same checked-out revision on the Windows test host, using native Windows Node.js 22 and the repository's locked browser workspace dependencies. Keep the test browser server and candidate web server on loopback. Use an approved private connection to forward the runner's `127.0.0.1:9314` to the Windows browser server and Windows `127.0.0.1:3169` to the candidate web server on the runner. [Playwright remote browser API](https://playwright.dev/docs/api/class-browsertype#browser-type-connect)

```powershell
npm.cmd ci --workspace tests/browser
npm.cmd exec --workspace tests/browser -- playwright install chromium
npm.cmd exec --workspace tests/browser -- playwright run-server --host 127.0.0.1 --port 9314
```

Run the existing acceptance suite on the Linux stack host with the Windows platform assertion. For a different private port mapping, update the endpoint and web-port values together with their respective forwards.

```bash
NORTHWRIT_PLAYWRIGHT_ENDPOINT=ws://127.0.0.1:9314/ \
NORTHWRIT_EXPECT_BROWSER_PLATFORM=windows \
node apps/api/scripts/verify-source-journey.cjs --acceptance --production-web \
  --api-port 3168 --web-port 3169 --gateway-port 56081 \
  --evidence /tmp/northwrit-phase4-windows.json
```

The evidence records the browser-reported platform, browser version and remote transport. Record the Windows build alongside it. The runner supplies isolated owner and viewer accounts and copies the downloaded DOCX back to the runner for inspection. Stop the Windows browser server and private forwards after the run.

The transport smoke test passed all 21 acceptance checks against the production web build using a separate Playwright server process on the same Linux machine. The browser reported Chromium `156.0.8078.4` on Linux. The run verified remote upload and DOCX transfer, draft recovery, and access revocation. Windows-host and cross-host forwarding verification remain pending.

## Production web acceptance

On December 1, the disposable Next.js production build passed and served the connected matter workflow through `next start`. On Node 22, the acceptance runner passed all 21 checks on a fresh database and again after upgrading from `7fb51fe`. Both runs used Chromium for the connected browser journey. The journey covered sign-in, upload and source selection, draft revision comparison, DOCX export, exact-text recovery after Back/Forward navigation, and viewer access revocation. The fixture used a loopback response for AI authorization checks. The run cleaned up its disposable resources. [Reproduction command](NorthWrit-Phase-4E-Acceptance-Verification.md#reproduction)

## Word task pane

The add-in application and end-to-end test type checks passed. Three server tests verified task-pane serving, authenticated API proxying, and backend-origin validation. Seven Chromium tests passed with the Office.js shim and intercepted API responses. They cover citation chips, selecting exact text, declining to select a missing quote, case-insensitive matching, document structure, and applying a tracked edit to a heading.

The connected browser checks on Linux provide the Phase 4 web evidence. If Word is selected, run the citation and editing workflow in Word on Windows or an authenticated Word for the web session that permits sideloading. This Linux environment has no such authenticated session.

## Desktop checks

Twenty Electron workspace unit tests passed in Linux. The schema-upgrade test also passed on GitHub's Apple Silicon runner with the bundled PostgreSQL binaries. The configured release workflow catalog returned HTTP 404 during that run. The manual unsigned packaging smoke test uses a validated synthetic catalog to exercise offline startup. Release packaging still requires an accessible approved catalog. [Native upgrade run](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/46088683368/job/140804195080)

GitHub passed the unsigned Apple Silicon packaging and launch test on `fdf930b`. It covered cold boot, signup and onboarding, matter creation, PDF upload, download via the revocation-checked source route, and text extraction by the bundled parser. It also verified guest sign-in and persistence of the guest matter and uploaded file across a clean relaunch. [Packaged desktop run](https://github.com/VenkataAnilKumar/NorthWritX/actions/runs/46090030745/job/140808625939)

The Linux Electron development shell passed the connected citation-to-DOCX journey against disposable Auth, PostgREST, PostgreSQL, worker, and filesystem-storage services. The test used a private Xvfb display and the container's required `--no-sandbox` launch flag. It used a fresh Electron profile and download directory.

1. The test uploaded a synthetic agreement and amendment and submitted both versions through the normal matter chat endpoint. NorthWrit persisted the direct 47-day notice answer and a verified citation to the exact amendment version. Requests from a foreign user and a revoked editor were denied.
2. The test saved the answer as a draft through the authenticated work-product API. The draft recorded both document versions. The unrelated user was denied an export.
3. A fresh Electron window signed in through the UI, opened the persisted answer and its citation, and fetched the expected amendment version. The draft editor displayed the saved answer.
4. The **Export revision 1 DOCX** action reached the authenticated export endpoint. Electron's native download handler reported completion and saved the file to the isolated download directory. Inspection of `word/document.xml` in the saved file confirmed the 47-day notice period and the amendment version identifier.

The run used the direct document lookup for the notice answer. It exercised this citation, source navigation, and export flow in the Linux development shell. macOS signing, packaging and release catalog access are deferred from the Windows and web pilot. Cleanup removed the run-owned stack and fixtures.
