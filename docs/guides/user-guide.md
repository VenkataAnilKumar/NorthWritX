# NorthWrit user guide

Navigation updated December 27, 2026. The original capability baseline was reviewed November 14, 2026 against `7c08dba`. Matter, contract review, research and approval steps were updated December 29, 2026 from the source at `78adcf0e`. This guide describes existing application surfaces. Available models, tools and content depend on your account, workspace and instance configuration. The [product catalogue](../02-product/NorthWrit-Product-Catalogue.md) explains capabilities and limitations; the [proposed journeys](../04-specs/Northwrit_User-Journeys.md) describe future legal workflows.

## Navigation

The main destinations are **Assistant**, **Matters**, **Library**, **Workflows**, **Agents** and **LexHub**. Library groups Files, Templates and Playbooks. Workflows groups saved workflows and Reviews. Settings and Account are at the bottom, with Administration for owners and admins of the active organization. Open IDE through Settings → Advanced.

### Open Agents

Select **Agents** below **Workflows**. If your workspace has the Agents sidebar, the main menu changes to **Agent Inbox**, **My Agents**, **Agent Builder**, **Legal Teams**, **Tasks & Runs** and **Approvals**, with **Resources** at the bottom. Select the back arrow next to **Agents** to return to the main menu, which opens **Assistant**. Settings, Administration and the account menu stay at the bottom. On a phone, select **Open sidebar** to see the sections. **Tasks & Runs** is the view this guide calls **Runs**. **Legal Teams** replaces **Teams**. **New task** opens **Overview**, which has no sidebar entry. To open LexHub, select **Explore LexHub** at the bottom of the page or go back to the main menu.

If your workspace opens **Agent Inbox**, pending decisions appear first in deadline order. Search covers the next ten decisions and the ten latest runs. A run in both lists appears once. The Approvals count covers all pending decisions. Choose **Review decision** to open the exact run in its Matter. Opening the run leaves it private.

For a pending Contract Review, choose **View finding** to compare the original notice period, the amendment and the playbook limit. The change from the original and the excess over the limit answer different questions. For example, going from 30 to 47 days adds 17 days and exceeds a 45-day limit by 2 days.

In the local sidebar evaluation, **View finding** opens a separate review with your filtered **Tasks**. Expand or collapse a status group, select another task, or choose **Back to Agent Inbox** to return to your original filter. Completed tasks link to their existing runs. The number beside Tasks counts only the loaded matches.

Choose **Inspect passages** to check the agreement, amendment and rule together. Use **Panel width** on larger screens or press Escape to return to the finding. If verification fails, check the deadline and source access in the Matter before retrying. Sharing and stopping remain in **Review decision**.

Use **Needs attention** for failed or interrupted work and **History** for stopped runs and closed reviews. Choose **Refresh activity** to check for changes. For older work, choose **Browse full history by Matter**. Select **New task** to open the task box in Overview.

In the local My Agents directory, switch between **Cards** and **List**. When at least two agents match, use **Name A–Z** or **Name Z–A** to reverse the order. Search ignores case and spaces. These display choices reset when you leave the directory. Choose **Configure preset** to edit Contract Review or **Choose a Matter** to select where to use it.

**Overview** shows the task box, your three latest runs and a searchable Matter directory. **My Agents** lists your installations. Search by starter, skill or current Contract Review preset name. **Recent activity** shows the latest visible run for each listed starter among your ten most recent runs. A Contract Review may have used a different preset or none at all. For older work, open the Matter’s run history. **Runs** lists your ten most recent runs. **Approvals** shows the next ten decisions by deadline. Open the Matter for the full history. Select **Teams** to start a guided Contract Review or **Resources** to inspect a starter’s procedure.

1. Select **Choose a Matter** or type `@` to choose a Matter you can edit or reuse an eligible saved notice review. A saved review keeps its original Matter.
2. Type `/` or select **Skills** to see the available procedures. Choose **Compare notice periods** to check an amendment against a playbook limit. Selecting the shortcut keeps your text and Matter. The Ontario email exercise appears only for eligible users in its designated Matter.
3. Select the up arrow (**Review task**) to check the proposed procedure and inputs. NorthWrit matches your wording locally to a fixed procedure. An agreement alone does not identify the task. If you ask to email a supplier too, choose **Compare notice periods only** to proceed without sending anything. Use **Assistant** for an open-ended question.
4. Follow the link to check the evidence or test a saved setup. Starting a private run and sharing its result each require a separate decision. **New task** clears the composer.

**Keyboard shortcuts.** At the end of a task, type a space followed by `@` or `/`. Press **Down Arrow** to move to the first saved review, Matter search or available skill. Use **Tab** to move between options and **Enter** to select a button. **Escape** returns to the task without changing your text. A selected saved review stays attached as you edit. Use **Remove saved review** to detach it while keeping your task and Matter.

### Inspect a skill

Open **Agents → Resources** and use **Search skills and procedures**. Try `pinned excerpts` to find **Notice period comparison**. Read **What you need**, **How it works** and **Private result**. Open the sample amendment to check why an increase of 17 days puts the term 2 days over the limit. The example uses sample clauses and reads no Matter files. Select **Choose a Matter** to continue with your own evidence.

### Choose a Contract Review team

1. Open **Agents → Teams**. Choose **Findings Drafting** for a cited comparison or **Work Product Drafting** to include suggested wording when the amendment exceeds the notice ceiling.
2. Select **Term Review** to flag a missing schedule you report, or **Completeness Review** to stop until you can address the gap. Both check the selected clauses, citations and calculation. Neither detects missing documents automatically.
3. Set **Maximum preparation attempts** from one to five, including the first attempt. Check **Review sequence** as you change specialists. The final decision stays with you. Choose a Matter you can edit and open a draft with the agreement and amendment attached.
4. Select **Review contract notice**, choose your playbook rule and paste both notice sentences. Select **Preview notice finding**, check the evidence and team, then **Confirm and prepare privately**.
5. Select **Open review in Agents**. Expand **Assistant handoff** for specialist versions and **Review history** for the result. Read the cited sources before sharing. These checks cannot determine which amendment governs.

If your workspace has the Agents sidebar, open **Legal Teams** instead. **Team settings** lists the members, the attempt limit and when work stops. Select a member to see what it receives and passes on. Change the drafting or review role on that member’s page, then return to **Team settings** and select **Choose a Matter**. Your choices stay in the page address, so you can reload or bookmark them.

If preparation is interrupted, use **Retry preparation** while attempts remain. If the report is withheld, check the inputs and start a new review. Saving to the Matter and submitting for Folio approval are separate decisions.

### Choose which agents your firm can use

Owners and administrators of a firm workspace with the Agents sidebar can open **Agents → Permissions**. Everything is allowed until you change it.

1. Turn off a skill, specialist or tool to withdraw it. The page tells you if Contract Review can no longer run.
2. Select **Save permissions**. It applies to everyone in the workspace straight away.
3. To restore it, turn it back on and save again. **Recent changes** shows who changed what.

Withdrawing a part stops queued and running reviews that use it. A report waiting for a decision is withheld. If you restore the part before the review deadline, the decision comes back. Reports already saved to a Matter stay there, and editors can still make their own notice comparison. These permissions do not cover Research Memo.

If a page says an administrator has withdrawn an agent, specialist or tool, choose another specialist, turn the tool off in **Agent Builder → Tools** or ask your administrator.

### Resume a private review

In **Agents → Runs**, search your ten most recent runs by Matter, agent or status. **Needs review** narrows those ten. For pending decisions outside that list, open **Approvals**. It shows up to ten decisions in deadline order and counts all pending decisions. Search filters only the displayed list. Select **Review decision** to see the evidence in its Matter. You decide whether to share the result there. Use **Browse full history by Matter** to find older work.

On the Assistant start screen or the Workflows list, select **Agent activity**. Choose **Runs** for recent work or **Approvals** for decisions awaiting your review. Select a row to open that run in its Matter. You can also open it from **Agents** or **Matter → Agents**. Opening the list never starts a job or shares a report.

For a pending Contract Review, expand **Inspect clauses and playbook rule** to compare the selected agreement and amendment excerpts against the rule. The file links open the pinned document versions. Select **Save report to Matter** to share the draft with Matter readers or **Stop run** to stop the review. Stopped runs remain in history and leave Approvals.

Choose **Refresh activity** to check for changes. The list also refreshes when you reconnect or return to the browser tab. Press Escape to close the dialog without navigating away.

### Install and reuse a starter

1. Open **LexHub → Discover**. Search for **Contract Review** and expand **How it works and what it needs**. Open each sample clause to compare the agreement, amendment and playbook limit. The Ontario Research Memo is available only to the configured pilot reviewer.
   If your workspace has the LexHub sidebar, open **LexHub → Agents** and select **Contract Review** instead. Its page shows what it needs, how it works and the same sample clauses. **Legal Skills** explains the procedure it follows. After you add it, the page shows your setup and a **Remove** button.
2. Select **Add to My Agents** and open **My Agents**. This saves a personal shortcut in the current workspace. It grants no document access and starts no job. You can also start directly inside a Matter.
3. Choose **Configure preset** or open **Agents → Agent Builder**. Name your workflow and add any private reviewer instructions. For example, “Confirm the notice address before sharing.” Only the reviewer sees this reminder. Leave out confidential details.
4. [Describe the review](#describe-a-notice-review) or set the minimum excess manually. Choose the drafting and review specialists and decide whether to **Include change from the original notice period**. Select **Save private draft** to continue later in the same workspace. The heading shows **Private draft** when the save succeeds. **Unsaved changes** means you still need to save or test your edits.
5. Select **Test example**. This saves the draft and its synthetic result. With an original of 30 days, an amendment of 47 and a ceiling of 45, the notice period increased by 17 days but exceeds the ceiling by only 2. A minimum of 3 stops preparation. Set it to 2 and test again. **Completeness Review** also stops if you mark a schedule missing.
6. After a passing test, select **Save private version**. Editing any field requires another test. Choose a private or saved Contract Review without a setup. If none is available, start a review and return when the report is ready. You do not need to share it. Check the Matter, clauses and rule before selecting **Copy to Matter draft**. **Cancel copy** leaves the original review untouched.
7. Inspect the copied workflow, select **Test setup** against the Matter evidence, then **Enable for me**. Select **Run privately** and check the clauses and reviewer instructions before sharing. The private instructions stay out of the report. A private source must remain open and unexpired to use its setup. Retrying the source requires a fresh setup test. Only **Save report to Matter** shares a report with Matter readers.
8. To go back, discard unsaved changes or the private draft and restore a previous version as a new one. **LexHub → Installed → Remove** hides the starter and draft history until reinstallation. Existing Matter copies stay separate. To stop a copy, select **Disable** in the Matter.

Owners and editors can use agents. Viewers can open the Matter and need editor access to run an agent. **Build Agent** reuses the sources and rule of a saved review or a private review you chose in Agent Builder. [Test the threshold](../07-implementation/NorthWrit-Phase-6B-My-Agents.md#build-a-private-agent) before enabling it for yourself.

### Describe a notice review

If your workspace has the Agents sidebar, Agent Builder has eight pages: **Visual Builder**, **Instructions**, **Knowledge**, **Skills**, **Tools**, **Guardrails**, **Test & Save** and **Versions**. Select them in the sidebar, or from the page list on a phone. **Visual Builder** shows how the review runs. Select a step to change its settings. After you test the example, the steps it reached are highlighted. You cannot add or move steps. **Tools** lists what each specialist does and has a switch for the one step you can leave out. Your edits are kept as you move between pages. Closing or reloading the tab before you save loses them.

In **Agents → Agent Builder**, open the installed **Contract Review** starter. Open **Describe changes** if the description is hidden. Select **Use example** or enter one supported sentence per setting. Separate sentences with periods.

In the local Builder evaluation, the empty description offers three examples instead of **Use example**. **Flag supplier exceptions** suggests a two-day minimum and findings only. **Draft wording for any excess** suggests a one-day minimum and proposed language. **Compare every amendment** removes the minimum and includes the change from the original. Selecting an example fills the editor. Clear the text to see all three again.

> Flag supplier notice periods at least two days above the playbook limit. Show findings only. Include the change from the original.

1. Select **Review setup**. Compare the proposed minimum, drafting style and comparison with your current choices. Settings you omit stay unchanged. Use digits from 1 through 999 or spell out one through ten. “Always prepare a report” removes the minimum. “Suggest wording” requests proposed language when the limit is exceeded.
2. Adjust the proposed fields directly if needed. **Apply changes** updates the editable form. **Cancel preview** preserves the form and returns to your description. Changing the description or form clears the preview.
3. Name the preset and check the reviewer, attempt limit and private notes. Select **Test example** again after applying changes. Saving a private version and enabling it for a Matter are separate steps.

The description stays in this editor and disappears when you leave. Only structured settings go into your private draft. This step uses local rules and makes no model call. If the request mixes supported settings with an action such as emailing a report, the entire proposal is blocked. Correct the wording or use the manual controls.

### Stop, retire or compare a version

If your workspace has the Agents sidebar, open **Agents → Agent Builder → Versions**.

- **Suspend** stops a version you no longer trust. Enter a reason. Its Matter setups cannot run, its queued reviews stop, and its unshared reports are withheld. **Resume** lifts this. Select **Retry preparation** on a review that stopped.
- **Retire** is permanent. The version's setups cannot start another review. Reviews already started can finish, unless you suspended the version first.
- **Restore as new version** brings earlier settings back. **Copy to new draft** lets you change them first. Both need any open draft saved or discarded.
- **Compare versions** runs two versions on the same six made-up examples and marks what differs. It uses no Matter data and does not tell you which result is right.

**History** shows each change and its reason. Only you see your versions and reasons.

### Share a setup with your firm

1. In **Agent Builder → Versions**, select **Share with firm** on a saved version and say what it is for. Colleagues will see its name, its settings and your email. Your private reviewer instructions and Matters are not shared.
2. An administrator approves it or sends it back with a reason. You see the answer on the same page.
3. Colleagues find it in **My Agents** or **LexHub → Agents** under **From your firm**. **Use this setup** saves a private copy as their next version.

If an administrator withdraws a shared setup, every copy stops and its unshared reports are withheld.

### Run a review on a schedule

Enable a Contract Review setup in its Matter first. Then open **Agents → Tasks & Runs → Schedules** and select **Add schedule**. Choose how often, a time and a time zone.

Each review stays private and waits for your decision. The next one is skipped while the last is still open. If the evidence, your access or a permission changes, the schedule stops and says why. Fix the cause, then select **Resume**.

### File an approved report to Google Drive

You can file a report if you are the Matter’s reviewer and you approved it. First, an administrator opens **LexHub → Apps → Google Drive** and sets the permission to **Needs approval**. Then connect your own account in **Settings → Connectors**.

1. Open **Agents → Approvals → File to Google Drive** and select **Choose folder**.
2. Pick a folder, or select **New folder** and name one. The list shows only folders NorthWrit made or you shared with it. Select **Review filing**.
3. Check the file, account, folder and who can open it. Choose **Approve and file** and select **Submit** within 15 minutes.

For example, if the folder is shared with your client, their address appears before you approve. Each revision can be filed once.

If Google doesn’t confirm the file, select **Check Google Drive**. NorthWrit looks for it and never sends it again unless you approve that.

This section appears only if your NorthWrit was built with it switched on.

### Recover a private notice draft

If a save is interrupted, **keep the editor tab open**. Agent Builder checks the saved settings. If you are offline, reconnect and choose **Retry check**. This checks the draft without sending the save again.

If another tab changed the draft, compare **Original**, **This tab** and **Latest**. For example, to keep your minimum notice period and the other tab’s reviewer instructions, select only your minimum. Choose **Reapply selected edits**, review the form and run **Test example** again. Reapplying alone saves nothing.

To give up local changes, choose **Use latest** and confirm **Discard my edits**. If your edits are already saved, choose **Open latest settings**. If the saved draft has not changed, choose **Return to editor** and try again. Unsaved edits disappear when you reload, leave the editor, sign out or change workspaces.

## Sign in and select a workspace

Open your instance's application URL and sign in. If registering by email, confirm the address before signing in. In the local development stack, confirmation messages appear in Mailpit. An administrator can provide the instance-specific setup and recovery instructions.

Select Personal or the relevant organization in the workspace switcher before choosing content, models or connectors. The selected workspace matters: a connection configured in Personal is not automatically available in an organization. Organization membership also does not grant access to every private project or item.

## Connect an available model

Use the onboarding model step or Settings → Bring Your Own Keys for a personal provider connection. Organization providers are managed through organization settings by authorized administrators. Choose a model offered for the workspace and task; use [provider guidance](../engineering/direct-provider-models.md) if a provider or saved selection is unavailable.

A local Ollama or OpenAI-compatible model requires instance configuration and a reachable endpoint. Selecting it does not disable every external connector or web request. Ask the administrator about actual data-handling requirements before using confidential documents.

## Organize work in Matters

Open Matters to create or select a matter. Each Matter has **Overview**, **Documents**, **Conversations**, **Reviews** and **Drafts**. Owners and editors also see **Agents**. **Research** appears only when an operator has configured it for that Matter.

A Matter can record the client name, jurisdiction and status (open, on hold or closed). These fields describe the work; they do not change who has access. Check the access and sharing settings for the intended collaborators.

Use a separate Matter for each evaluation. If a Matter or file is unavailable, ask an authorized owner to check sharing rather than copying the material into a broader workspace.

## Add and inspect documents

Use Library for files/templates or the relevant project/workflow destination for its assets. Upload a supported file and watch its transfer and processing outcome. Successful transfer alone does not mean extraction is complete. Open the processed document to check the expected content before relying on answers about it.

If processing fails, keep the named error and document context for support. A scanned document may have incomplete text coverage; do not assume that every page was read. Templates and preset documents can have publisher-specific license terms. See [document text](../engineering/document-text-search.md) and [preset templates](../engineering/preset-templates.md).

## Ask Assistant and inspect sources

Open Assistant or a project's conversation, select an available model and attach/select authorized context. Ask a focused question and inspect linked source material in the response. Model output needs review even when it includes a citation.

When comparing an agreement and amendments, attach every relevant file to the same message in the matter conversation. For two to six attachments, NorthWrit supplies the exact versions and checks that each has readable indexed text before requesting an answer. If it reports an incomplete comparison, check file access and text processing. Use fewer or shorter files if the selection is too long. Open the cited passage to confirm which clause controls.

With Ollama and web search off, attach the documents, ask one focused question, and add **Cite the exact passage for each answer.** NorthWrit returns quoted evidence when it can verify a matching passage from every selected file. If an attachment does not contain the answer, select only the relevant files or narrow the question.

If your organization has Shield configured, Matter conversations accept only the approved Matter, model and two selected document versions. Other requests in that organization's Matters are refused. Ask your administrator which Matter and documents to use.

Supported streams can reconnect while their server-owned run exists. Use the explicit Stop control when you intend to cancel; closing a tab or losing the connection does not necessarily stop generation. Recent activity provides saved conversations and other recent work; it is not the Word conversation list.

Optional web search is controlled under Settings → Features and applies to Assistant/project chats. CourtListener can be connected for US case law. These tools do not provide Canadian legal coverage or a CiteCheck result. For the separate pilot, see [Research Ontario electronic contract law](#research-ontario-electronic-contract-law). See [web search](../engineering/web-search.md) and [CourtListener](../engineering/courtlistener.md).

## Review documents in a table

Open Workflows → Reviews or a project's review area, select authorized documents and configure the extraction questions. Inspect generated cells and their cited evidence. Missing/failed extraction must not be interpreted as a negative legal finding.

Review chat and generation have different permissions and execution paths. The selected instance may use queued extraction. Do not assume that closing the page cancels the job or that every asynchronous job supports the same Stop behaviour. See [generation contracts](../engineering/backend-architecture.md#tabular-review-generation).

## Draft and use playbooks

Open Library → Playbooks to author rules or import a supported negotiation guide. Inspect compiled rules, preferred/fallback positions and source references before running a contract review. Manually authored rules do not have imported source references. Reviews retain saved-rule snapshots, so editing a playbook is distinct from rerunning a review.

Inspect proposed document edits and accept/reject them deliberately in the applicable editor/client. Accepting an edit is not an approval. See [playbooks](../engineering/playbooks.md).

### Save a draft in a Matter

Open **Matters → Drafts** and choose **New draft**. Add the text, scope and assumptions, then attach the exact document versions it relies on. Each save creates a new revision. If your session is interrupted, look under **Private recovery copies** and choose **Recover edits**. Only you can see those copies, and they expire after 24 hours.

### Check a contract notice period

This pilot compares one notice period with one playbook limit. It uses fixed rules, not a model.

1. Save a draft with the agreement and its amendment attached as sources. You need Matter editor access and must own the playbook.
2. Under **Contract Intelligence**, choose **Review contract notice**. Select the playbook, the rule, the original agreement and the operative amendment. You decide which amendment governs.
3. Paste each full notice sentence exactly as it appears, such as “The notice period is 30 days.” The rule must read “The notice period must not exceed 45 days.” Other wording is rejected.
4. Choose **Preview notice finding** and check both passages against the limit.
5. Choose **Prepare private report** to review it privately first, or **Save draft review report** to share it with the Matter's readers.

For a guided version, see [Choose a Contract Review team](#choose-a-contract-review-team).

### Approve and export a notice report

1. The Matter owner opens the saved report, finds **Folio review** and chooses **Manage Matter reviewer**. The reviewer must be a Matter editor or owner and cannot approve a revision they wrote.
2. An owner or editor chooses **Submit revision** (the button includes the revision number).
3. The reviewer chooses **Approve revision** (also numbered) or **Request changes** with a reason. To correct a report, save a new revision and submit that one.
4. After approval, choose **Export approved DOCX**. If a cited source or the selected rule changes, the approval no longer applies and the export is blocked. Run a new notice review to refresh the evidence.

Folio review covers notice reports only. Other drafts export as **DRAFT — NOT APPROVED**.

### Record whether a source supports a claim

Open a saved draft and choose **Review contract claims**. Copy the claim from the draft, select its pinned source and paste the exact passage. Mark it **Verified**, **Unverified** or **Contradicted** and explain why. If the draft refers to a document you do not have, choose **Referenced source is missing** and name it. NorthWrit records your assessment; it does not judge the claim for you.

## Research Ontario electronic contract law

This pilot covers selected provisions of Ontario's *Electronic Commerce Act*. If the Matter has no **Research** tab, it is not configured. It is also unavailable in deployments that run the API in production mode.

1. Open **Matters → Research**. Enter the question, choose the jurisdiction and set the as-of date. Only Ontario is covered. The question is saved with the memo, while the jurisdiction and date determine which provisions appear.
2. Choose **Open electronic contract provisions** and read each passage.
3. Write your **Finding**. Choose **Save memo** to share it in the Matter, or **Start source check** to keep the run private until you approve it.
4. Open the saved memo. Under **CiteCheck**, copy a claim from the finding, select its cited passages, choose an assessment and give your rationale. An assessment shows **Unavailable** if its evidence can no longer be inspected.

To update a memo, choose **Start memo for a new as-of date**. The original stays unchanged. The model-assisted Ontario Research Memo is limited to the configured pilot reviewer. These outputs have not had independent legal review; check them before relying on them.

## Reuse workflows and control memory

Use Workflows for reusable Assistant or tabular instructions/assets permitted in your workspace. Check the intended inputs, model and tool requirements before running one. Pack/catalogue availability does not establish a general marketplace or sandboxed plugin platform.

Settings → Memory controls optional user/workspace memory; projects can have shared memory. Inspect or edit it when needed. Memory is reference context, not legal evidence or a permission override. Updates can occur after a conversation becomes quiet rather than during the live answer. See [memory controls](../engineering/memory.md).

## Connect external services and approve actions

In Settings → Connectors, select the correct workspace, browse Discover or add an authorized custom server. Complete the service's consent flow and inspect its enabled tools. Google sign-in is separate from connecting Drive, Gmail or Calendar.

Check read-only and approval settings before allowing writes. When a proposal requires approval, inspect the exact recipient, content or other action details and approve or reject it explicitly. Changing/deleting a connection may invalidate pending actions. MCP, Google Drive, Gmail and Calendar settings can allow writes without approval; do not assume that every external write will present a confirmation.

Word and Tabular Reviews cannot show the required MCP write approval interface and refuse those actions. See [connector controls](../engineering/connectors.md#write-actions-and-approvals) and [Google Workspace](../engineering/google-workspace.md).

## Download and export

In **Matters → Drafts**, open a saved draft and choose **Compare with revision** under **Revision history**. The comparison orders the two saved revisions from earlier to later and shows additions, removals, and changes to source references. Edits in the current editor stay in place while you compare.

Use the relevant document/project export controls for content you are authorized to access. Project manifests can record document-version hashes and accept/reject history. Hashes or optional signatures prove specific integrity properties; they do not certify the document's legal accuracy or approval status. Some older versions have no recorded hash and remain unverifiable. See [export verification](../engineering/tamper-evident-exports.md).

## Use Word or desktop

The [Word task pane](../../apps/word-addin/README.md) supports document-aware chat, workflows, quick actions and tracked edits. It currently uses the Personal workspace; organization documents and workflow assets cannot be attached. Word chat history is separate from web Assistant history. Follow the client guide for HTTPS and sideloading.

The [desktop client](../../apps/desktop/README.md) provides native window/connection behaviour and a macOS local-mode configuration. Installed package capabilities, model setup, native conversion dependencies and signing vary. Ask the administrator which client and release have been accepted for your use.

## When something fails

Check the workspace, item access, provider availability and document processing state first. Keep the safe error message and request identifier for support. Do not include API keys, auth cookies or client document contents in a screenshot/log attachment. The [administrator guide](administrator.md) and [troubleshooting guide](../engineering/troubleshooting.md) cover operational investigation.

## Planned legal workflow

The research, contract review, approval and Shield steps above cover bounded pilots. Wider Canadian sources, approval for other work products, broader Shield controls and external filing remain planned in the [implementation plan](../07-implementation/NorthWrit-Implementation-Plan.md). The [workflow contracts](../04-specs/Northwrit_Workflow-Contracts.md) describe target requirements, not current controls. See the [capability matrix](../04-specs/NorthWrit-Capability-Matrix.md) for the distinction between existing building blocks and remaining acceptance work.
