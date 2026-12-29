# NorthWrit LexHub

**Phase 6B · December 27, 2026.** LexHub is the sixth Home destination after Agents. It lets a lawyer inspect a starter and save it for personal use in the selected workspace. The wider catalog below remains a design target.

## What exists today

The [Home sidebar](../../apps/web/src/app/components/shared/AppSidebar.tsx) opens [LexHub](../../apps/web/src/app/%28pages%29/lexhub/page.tsx) with one **Discover** catalog and an **Installed** view. Older links to `/lexhub?view=agents` open Discover. Search available starters by name, skill, purpose, publisher or version identifier such as `contract-notice@1`. Contract Review is rule-based. Research Memo is restricted to its configured pilot. Installation pins a version for one person and workspace. It grants no new permissions.

A build with `NEXT_PUBLIC_LEXHUB_CATALOG=1` replaces Discover with **Agents** and **Legal Skills**, keeps **Installed**, and gives each listing its own page. **Agents** also shows Contract Review setups [approved for your firm](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#phase-6d1--share-a-setup-with-the-firm--as04-cn03-and-cn06). See [Phase 6B.10](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b10--lexhub-sections--as05-ag04-and-ag05).

[Agents](../07-implementation/NorthWrit-Phase-6B-My-Agents.md) shows installed starters, private activity and the Matter directory. Agent Builder saves a versioned notice preset. Copying the settings to a private or saved review creates a private draft that requires fresh testing. Removal hides the preset history until reinstall and leaves existing copies alone.

[Settings → Connectors](../../apps/web/src/app/%28pages%29/settings/connectors/page.tsx) already offers discovery, account setup and tool controls for services such as Google Drive, Gmail, Google Calendar, CourtListener and custom MCP servers. Availability depends on configuration. [Connections are private](../engineering/connectors.md#workspace-availability) to the person and workspace. Existing write approval settings vary by connector. LexHub integration listings, Settings → Plugins and agent-specific tool assignment remain planned.

### Where private work appears

**LexHub → Installed** manages personal installations. Search uses the starter’s public description, skill, publisher and version. **Agents → My Agents** shows the current private preset name. Recent activity appears separately. For Contract Review, the [activity link](NorthWrit-Agent-Experience-Review.md#fix-before-expanding) selects the latest visible Contract Review in the recent list. It does not establish that the run used the displayed preset. Only the personal view searches preset names. See the [workspace behavior and limits](../07-implementation/NorthWrit-Phase-6B-My-Agents.md#from-discovery-to-a-private-review--december-27-2026).

## Inspect a skill before installation

A lawyer deciding whether to use Contract Review needs to distinguish two questions. How much did the amendment change the notice period? How far is the new term above the playbook limit? The [catalog](../../apps/web/src/app/components/agents/StarterCatalog.tsx) pairs a starter with a [synthetic comparison](../../apps/web/src/app/components/agents/NoticeExample.tsx) in **LexHub → Discover** and **Agents → Resources**. In **Resources**, **Search skills and procedures** matches the published description, inputs, method, result, scope and version of eligible skills. The example sits beside the procedure on wide screens and follows it on narrow screens. Installed lists stay compact.

The example uses the [Agent Builder defaults](../../apps/web/src/app/components/agents/starters.ts). The agreement requires 30 days, the amendment requires 47 and the playbook limit is 45. The increase is 17 days and the excess is 2 days. Each source opens in one action and highlights the relevant term. Opening a passage makes no request and grants no access. This fixed illustration cannot validate a preset, count as a run or authorize sharing.

### Design research and decisions

The review used public product descriptions and walkthroughs on December 26, 2026. Authenticated product behavior was outside its scope.

| Observed pattern | NorthWrit decision |
| --- | --- |
| [Harvey Agent Builder](https://www.harvey.ai/blog/introducing-agent-builder) surfaces inputs and human decisions within a task. | Show the deliverable and who decides to share it before installation. Keep the actual decision with the private result. |
| [Legora Skills](https://legora.com/product/skills) separates choosing a procedure from adding context. | Search by task or skill and inspect the method without selecting client material. Independent skill installation remains a future capability. |
| [Clio](https://www.clio.com/features/legal-ai-software/) shows a Matter selector at the point of use. | Keep Matter selection explicit when starting work. Never default a catalog example to the last open Matter. |
| [Filevine LOIS](https://www.filevine.com/lois/legal-research/) highlights the passages supporting an answer. | Put the agreement, amendment and rule beside the comparison. Let the reviewer open several passages together and retain keyboard focus. |

### Phase 6B verification

For AS05 and AG05, the [component tests](../../apps/web/src/app/%28pages%29/agents/page.test.tsx) check the three terms, filtering, pilot visibility and absence of writes or navigation during inspection. The [browser scenario](../../tests/browser/e2e/matter-library-acceptance.spec.ts) exercises keyboard disclosure before installation. Run that scenario against the connected product for release acceptance. These checks cover discovery of a fixed procedure. Reusable assignment, revocation and publication still require the [Phase 6 delivery checks](../07-implementation/NorthWrit-Phase-6-Implementation-Plan.md).

On December 26, the three targeted web suites passed all 20 tests. An isolated Chromium render with synthetic library state verified Enter and Space, focus retention, highlighted terms, clearing the search and no horizontal scrolling at 320, 390, 990 and 1,120 pixels across light and dark themes. Automated accessibility checks found no WCAG 2.0 or 2.1 A/AA violations in the tested component states. This exercise did not run the authenticated workflow or test Windows.

## Product and publisher identity

**Agents** and **LexHub** keep their short sidebar names. The headers pair the destination name with its navigation icon. The footer identifies NorthWrit. Their [browser titles](https://nextjs.org/docs/app/api-reference/functions/generate-metadata) identify the destination and NorthWrit without exposing client or Matter names.

A reviewer can match a starter found in LexHub to its entry in My Agents or Matter Skills by checking **NorthWrit Official** and the version identifier. Both views read the [same starter definitions](../../apps/web/src/app/components/agents/starters.ts). The publisher describes who supplied the starter. It does not imply a firm has approved its use or reviewed its results.

The [connected browser check](../../tests/browser/e2e/matter-library-acceptance.spec.ts) verified all three browser titles, both desktop headers, the publisher and version, and the Agents header at 390 pixels on December 22, 2026. It completed installation, testing, private execution, approval navigation and removal with a synthetic account in Linux Chromium.

## Target catalog

The [Phase 6B workspace plan](../07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md) sets the following order. Show a section only when its full workflow is available. During migration keep Discover search and existing deep links working, including `/lexhub?view=agents`. Carry the search and selected listing forward when Agents replaces the starter catalog.

| Section | User goal | Owner and release condition |
| --- | --- | --- |
| Agents | Inspect a starter or approved team and its dependencies. | 6B. Open personal installations in My Agents. Gate team listings on support for all members and handoffs. |
| Legal Skills | Review the method, sample evidence and limits of a reusable procedure. | 6B. Reuse eligible skill descriptions in Agents → Resources. Offer installation only through a supported versioned resource. |
| Apps | Inspect a service, its actions, publisher, data destinations and requested scopes. | 6C. [Google Drive](../07-implementation/NorthWrit-Phase-6C-Google-Drive-Filing.md) is built behind `NEXT_PUBLIC_LEXHUB_APPS=1`. Link to existing setup in Settings → Connectors. Show approved plugin operations inside the relevant listing. |
| MCP Servers | Inspect an approved server and its tools. | 6C. Check policy for each tool. A connected server alone grants no execution rights. |
| Connected Apps | Check the current user’s connections in this workspace, including expired and revoked accounts. | 6C. Built with the same switch for Google Drive only. Continue in Settings → Connectors for authorization, scope changes and disconnect. Never expose tokens or other users’ accounts. |
| Installed | Review personal versions, dependencies and setup status. | Preserve current starter installs. Link to the owning surface and offer only supported lifecycle actions. |

Keep workflow definitions in Workflows and knowledge packs, templates and playbooks in Library. Link dependencies to those owners and preserve their version and audience rules. Installing a resource starts no job or schedule.

**Acceptance example.** Install a starter without connecting an account. It appears in Installed only. Connect an eligible service and check Connected Apps from two accounts. Revoke the connection and confirm the dependent action is blocked at dispatch while the installed version and existing Matter copies remain intact.

Launch with **NorthWrit Official** and **Firm Private** listings only. A firm-private listing must stay within its approved audience, including search results, previews and direct links. Expose each tab when its complete workflow is available. Partner publishing, community submissions, payments and the public Pack Exchange remain outside the pilot.

## Connectors and Plugins

A **connector** authenticates access to an external system. A **plugin** performs a defined operation. For example, a clause comparison plugin can work on two authorized local documents. A filing plugin also needs an authorized document connector. An MCP server may expose several tools through one connection. List the connection once and describe each tool's permissions. External agents receive delegated tasks under a separate approval policy.

### Example — file an approved report

1. A lawyer finds a filing plugin in **LexHub → Apps**. Its listing shows the publisher, version, compatible document connectors, data sent, write scope, required approval and a synthetic example.
2. The lawyer chooses **Install** or **Request approval** according to firm policy. Before confirmation, show missing dependencies and any new permissions. A firm administrator can approve an eligible version for a team. Each lawyer connects their own account through **Settings → Connectors**.
3. **Installed** shows **Setup required** until all dependencies and permissions are available. If a required connection is missing, offer **Connect account**. Keep the plugin disabled when policy denies a scope.
4. In **Agents → Resources**, select the approved tool. In **Agent Builder → Skills & Tools**, allow only the filing operation for that agent and test with synthetic material. A workflow step can reference the same approved operation. Assignment does not authorize a write.
5. At execution, select the Matter and report revision. Show the precise destination and outgoing content. The reviewer approves that specific action. The worker rechecks access and records the destination receipt against the run.
6. If the connection expires or is revoked before dispatch, block the action and explain how to reconnect or request access. If the destination acknowledgement is lost, reconcile the receipt before retrying. Leave an unknown outcome for review.

## Failure and recovery

| Condition | What the lawyer sees | Permitted next step |
| --- | --- | --- |
| No matching resource | Empty results with active filters | Clear filters or change workspace. Never disclose restricted listings. |
| Installation awaiting review | Requested permissions and review status | Withdraw the request or wait for a decision. |
| Connection expired | Setup required with the affected operation | Reconnect under the correct workspace and retry validation. |
| Plugin update requests new access | Current and proposed scopes side by side | Review the change or retain the current version if still allowed. |
| Tool withdrawn during a run | Blocked step and last completed result if still authorized | Choose an approved replacement and repeat validation before resuming. |

## Shared records and controls

Use the existing API, worker and authorization boundaries. Keep a single resource identity across LexHub, Settings, Library, Agents and Workflows. Separate the following records.

| Record | Required information and controls |
| --- | --- |
| Listing and immutable version | Resource ID, type, publisher, audience, license, version, integrity digest, dependencies, inputs, outputs, provider requirements, requested scopes and data destinations. Exclude client material and secrets. |
| Installation | Workspace, approved audience, resource version, installer, decision and state. Repeating an installation returns the existing record. Resolve required dependencies before enabling it. |
| Configuration | Connector credentials remain in the existing user and workspace store. Plugin policy limits operations, network destinations and resource use. Never copy credentials into definitions, exports or clones. |
| Assignment | Reference a version and permitted operations from an agent or workflow. The effective permissions are the intersection of firm policy, actor rights, source access, Matter restrictions and tool grants. |
| Run and receipt | Pin the resource versions used. Record actor, Matter, approval, operation, destination, payload digest, result and receipt under the audit and retention policy. Recheck access at dispatch and resume. |

Show dependency and scope changes before updating. Require fresh consent for wider access and retest changed definitions. For executable packages, verify publisher, integrity, scanning and isolation before activation. Block untrusted or unsupported packages. Show affected agents, schedules and workflows before removal. Revocation must stop future use, including queued work. Rollback cannot restore revoked grants. Preserve historical version references and receipts without exposing withdrawn content.

## Evidence and scope

- [Harvey Connector Library](https://www.harvey.ai/platform/connector-library) groups systems by category. Its [engineering account](https://www.harvey.ai/blog/how-we-built-harvey-connector-library) describes permission checks across providers. Use searchable listings and enforce scope for each operation.
- LobeHub's [catalog](https://github.com/lobehub/lobehub/blob/7fe5e4ac83e42010ce5de657ac4c28c0aaeb7762/src/features/Marketplace/Catalog/AgentCatalog.tsx) and [installation flow](https://github.com/lobehub/lobehub/blob/7fe5e4ac83e42010ce5de657ac4c28c0aaeb7762/src/services/installMarketplaceAgents.ts) separate discovery, duplicate detection and dependency setup. NorthWrit should block activation when a required dependency fails. The catalog and installer are design references. NorthWrit uses its own components and installation service under the [reuse review](../07-implementation/NorthWrit-Phase-6-Implementation-Plan.md#60--research-and-choose-the-runtime).
- The [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) describes scope selection and insufficient-scope handling for HTTP transports. Request the minimum scopes for the selected operation. Clio and Filevine directory requests returned HTTP 403 during this review.
- The [Phase 6 delivery checks](../07-implementation/NorthWrit-Phase-6-Implementation-Plan.md#lexhub-delivery-checks) define when to expose each capability. Confirm name availability before public launch.
