# Phase 6C.1 — File an approved report to Google Drive

**CN02 and part of CN04. Built and tested against a stand-in for Google Drive. Google's own service has not been tested.**

A Matter reviewer files one approved Contract Review report to a Google Drive folder. They see the exact file, account, folder and everyone who can open it, then approve. NorthWrit files one copy and keeps a receipt.

**User and problem.** A lawyer downloads an approved report and uploads it by hand. The wrong revision, the wrong folder or an unnoticed shared folder can disclose it. **Measure:** the filed bytes match the approved hash, one copy exists per revision, and nothing is sent after a withdrawal.

## Research

Checked on December 29, 2026. This environment cannot open legora.com or harvey.ai. Those rows rest on search summaries of the linked pages, so confirm them before quoting.

| Source | Finding | Decision |
| --- | --- | --- |
| [Legora integrations](https://legora.com/newsroom/legora-launches-integration-ecosystem-spanning-the-enterprise-legal-stack) and [Google Workspace](https://legora.com/blog/your-google-workspace-now-in-legora) | An administrator enables a service. Each person then connects their own account. Actions that change files need approval. | Adopt both steps. Link to the existing **Settings → Connectors**. |
| [Harvey Connector Library](https://www.harvey.ai/blog/connector-library) and [its help page](https://help.harvey.ai/articles/joining-harvey-mcp-connector-library) | Administrators choose connectors, people and single tools. Its help warns that a confirmation may not appear before every write. | Enforce approval in the database and worker. A prompt alone is not a control. |
| [Google Drive: create files](https://developers.google.com/workspace/drive/api/guides/create-file) | An app can reserve a file ID before uploading. A second create with that ID is refused. | Reserve the ID before approval, so a retry cannot make a second copy. |
| [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) | `drive.file` covers files the app made or the person picked. | Keep the existing scope. List only folders it can reach. |

iManage, NetDocuments and SharePoint appear in both products. Add one only with a named firm, a credential owner and a test account.

## Requirements

| Condition | Result |
| --- | --- |
| App not turned on | Off by default. A firm owner or administrator turns it on. In a personal workspace, its owner does. |
| Anyone other than the reviewer who approved the report | No report to file. The author cannot file it. |
| Folder shared by link, read-only, in a shared drive, or with people Google won't name | Refused before review |
| No decision in 15 minutes | Expired. Nothing is sent. |
| Report edited, evidence or approval changed, access lost, app turned off, connection replaced, or folder renamed or reshared after approval | Stopped with a reason. Nothing is sent. |
| Google refuses the file | Stopped. The reviewer can start again. |
| No answer from Google | NorthWrit looks for the file. If it can't tell, the reviewer chooses **Check Google Drive**. |
| Google confirms the file is missing | The same file, folder and ID can be sent again after a new approval. |

## Design

**LexHub → Apps** describes the app and holds the administrator's switch. **Connected Apps** shows only the reader's own account. **Agents → Approvals → File to Google Drive** holds the reports, the folder choice, the review and the history. Assistant, Matters, Library, Workflows, Administration and Settings did not change.

The screens are [adapted from LobeHub](../../apps/web/src/app/components/agents/lobehub/README.md#phase-6c1--apps-and-approvals): its app catalogue, app page, accounts, tool permission, folder picker and approval card. LobeHub can remember an approval or run without one. Both are removed, and no choice is preselected.

**MCP Servers** stays hidden because no server has a complete workflow yet.

## Architecture

- [The migration](../../apps/api/migrations/20261229_07_report_filings.sql) adds app permissions and filings, both closed to clients. It stores the approved bytes only until the filing ends.
- [The service](../../apps/api/src/modules/report-filing/reportFiling.service.ts) prepares the file and runs the job. The worker receives the bytes only after the database rechecks the app, approval, evidence, access and connection.
- [Drive calls](../../apps/api/src/lib/integrations/googleDriveFiling.ts) use the person's existing connection. The folder is read again just before sending.
- A filing writes the same release record as a download, plus an audit entry.

**Remaining gap.** Google offers no way to make an upload conditional on a folder's sharing. Someone could share the folder in the moment between the last check and the upload.

## Turn it on

Apply the migration before the new API and worker. Build the web app with all three switches:

```bash
NEXT_PUBLIC_AGENT_INBOX=1 NEXT_PUBLIC_LEXHUB_CATALOG=1 NEXT_PUBLIC_LEXHUB_APPS=1 npm run build --workspace apps/web
```

To stop filing, turn the app off in LexHub. Filings that haven't been sent stop. Rebuilding without the third switch hides the screens but leaves the server permission as it is.

## Verification

```bash
node apps/api/scripts/verify-source-journey.cjs --report-filings --evidence /tmp/report-filings.json
node apps/api/scripts/verify-source-journey.cjs --report-filings --schema-baseline 4be2fb5e --evidence /tmp/report-filings-upgrade.json
node apps/api/scripts/verify-source-journey.cjs --report-filing-browser --production-web --evidence /tmp/report-filing-web.json
```

These use real sign-in, Postgres, storage, API and worker, with synthetic Matters. [A labelled stand-in](../../apps/api/scripts/stand-in-drive.cjs) replaces Google for those processes only. The product has no setting that redirects Drive.

**December 29, 2026.**

- The database exercise passed on a new Postgres database and on one upgraded from the previous schema. It covered the refusals above, a double approval, a lost answer, a worker killed during an upload and a refused upload. One copy existed after each recovery.
- The signed-in journey passed in Linux Chromium on a production web build. An administrator allowed the app, the reviewer filed a report, and the first upload was lost on purpose.
- All 5,357 API tests passed. Another 101 skipped themselves.
- The journeys ran in a temporary copy with `xlsx` 0.18.5 from npm, because this environment cannot reach the site that serves the locked version.

**Not checked.** Google's own service, Windows, screen readers and dark mode.

### Check with Google itself

This needs a Google test account and a Google Cloud project, in an installation the tester controls. Follow [the Drive setup](../engineering/google-workspace.md#google-drive), then:

1. File a report to a new folder. Compare the downloaded file's SHA-256 with the fingerprint shown before approval.
2. File another to an existing folder shared with a second test account. Check that person is listed first.
3. Share the folder more widely after approval, with the worker stopped. Start the worker and confirm nothing is filed.
4. Disconnect NorthWrit in the Google account, then approve. Confirm the filing stops with a reason.
5. Cut the network during an upload, then use **Check Google Drive**. Confirm one copy exists.

Record the date, build and result of each here. Keep the app off for real client documents until they pass.
