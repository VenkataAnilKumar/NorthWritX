# NorthWrit LexHub

**Phase 6B · December 22, 2026.** LexHub is the sixth Home destination after Agents. It lets a lawyer inspect a starter and save it for personal use in the selected workspace. The wider catalog below remains a design target.

## What exists today

The [Home sidebar](../../apps/web/src/app/components/shared/AppSidebar.tsx) opens [LexHub](../../apps/web/src/app/%28pages%29/lexhub/page.tsx) with **Discover**, **Agents** and **Installed**. Search available starters by name, skill, purpose, publisher or version identifier such as `contract-notice@1`. Contract Review is rule-based. Research Memo is restricted to its configured pilot. Installation pins a version for one person and workspace. It grants no new permissions.

[Agents](../07-implementation/NorthWrit-Phase-6B-My-Agents.md) shows installed starters, private activity and the Matter directory. Agent Builder saves a versioned notice preset. Copying the settings into a completed review creates a private draft that requires fresh testing. Removal hides the preset history until reinstall and leaves existing copies alone.

[Settings → Connectors](../../apps/web/src/app/%28pages%29/settings/connectors/page.tsx) already offers discovery, account setup and tool controls for services such as Google Drive, Gmail, Google Calendar, CourtListener and custom MCP servers. Availability depends on configuration. [Connections are private](../engineering/connectors.md#workspace-availability) to the person and workspace. Existing write approval settings vary by connector. LexHub integration listings, Settings → Plugins and agent-specific tool assignment remain planned.

## Product and publisher identity

**Agents** and **LexHub** keep their short sidebar names. Both page headers use the NorthWrit mark. Their [browser titles](https://nextjs.org/docs/app/api-reference/functions/generate-metadata) identify the destination and NorthWrit without exposing client or Matter names.

A reviewer can match a starter found in LexHub to its entry in My Agents or Matter Skills by checking **NorthWrit Official** and the version identifier. Both views read the [same starter definitions](../../apps/web/src/app/components/agents/starters.ts). The publisher describes who supplied the starter. It does not imply a firm has approved its use or reviewed its results.

The [connected browser check](../../tests/browser/e2e/matter-library-acceptance.spec.ts) verified all three browser titles, both desktop headers, the publisher and version, and the Agents header at 390 pixels on December 22, 2026. It completed installation, testing, private execution, approval navigation and removal with a synthetic account in Linux Chromium.

## Target catalog

| User goal | Destination | Result |
| --- | --- | --- |
| Find an approved capability | **LexHub → Discover** | Search by task, practice area, jurisdiction, publisher, resource type or permissions. Show only listings available to the selected workspace. |
| Add a starter or specialist team | **LexHub → Agents** | Inspect a version and add it to **Agents → My Agents** or **Teams**. A team lists every member and its dependencies. |
| Add a reusable procedure | **LexHub → Skills** | Manage the approved version in **Agents → Resources → Skills**. |
| Add a repeatable process | **LexHub → Workflows** | Open the installed definition in **Workflows**. Installation starts no job or schedule. |
| Add a knowledge pack, template or playbook | **LexHub → Knowledge** | Open it in **Library**. Preserve source licenses, versions and audience restrictions. |
| Connect an external system | **LexHub → Connectors** | Inspect requested account scopes. Continue in **Settings → Connectors** to connect, change permissions or disconnect. |
| Add a processing tool or action | **LexHub → Plugins** | Inspect inputs, outputs and network use. **Settings → Plugins** manages approved versions, configuration, enablement and restrictions. |
| Review an installation | **LexHub → Installed** | Show version, owner, dependencies and setup status. Offer permitted updates, rollback, removal and a link to the owning surface. |

These eight tabs form the target catalog. Launch with **NorthWrit Official** and **Firm Private** listings only. A firm-private listing must stay within its approved audience, including search results, previews and direct links. Expose each tab when its complete workflow is available. Partner publishing, community submissions, payments and the public Pack Exchange remain outside the pilot.

## Connectors and Plugins

A **connector** authenticates access to an external system. A **plugin** performs a defined operation. For example, a clause comparison plugin can work on two authorized local documents. A filing plugin also needs an authorized document connector. An MCP server may expose several tools through one connection. List the connection once and describe each tool's permissions. External agents receive delegated tasks under a separate approval policy.

### Example — file an approved report

1. A lawyer finds a filing plugin in **LexHub → Plugins**. Its listing shows the publisher, version, compatible document connectors, data sent, write scope, required approval and a synthetic example.
2. The lawyer chooses **Install** or **Request approval** according to firm policy. Before confirmation, show missing dependencies and any new permissions. A firm administrator can approve an eligible version for a team. Each lawyer connects their own account through **Settings → Connectors**.
3. **Installed** shows **Setup required** until all dependencies and permissions are available. If a required connection is missing, offer **Connect account**. Keep the plugin disabled when policy denies a scope.
4. In **Agents → Resources**, select the approved tool. In **Agent Builder → Tools**, allow only the filing operation for that agent and test with synthetic material. A workflow step can reference the same approved operation. Assignment does not authorize a write.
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
