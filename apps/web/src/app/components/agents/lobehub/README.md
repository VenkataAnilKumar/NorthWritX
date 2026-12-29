# Agents component provenance

NorthWrit web maintainers own this local integration. The four files in Task come from [LobeHub AgentSidebar/Task at 326ed0c](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentSidebar/Task). Compare against that revision before updating any file. Retain the [community license](LICENSE), [Apache terms](Apache-2.0.txt) and modification headers.

**Local evaluation only.** Product owner clearance for commercial derivative use and distribution under NorthWrit's AGPL terms has not been verified. Resolve both before sharing a build or submitting these changes for distribution. The inbox flag controls visibility and does not guarantee bundle exclusion.

| Classification | Files | Changes |
| --- | --- | --- |
| Copied | LICENSE | Upstream terms unchanged. Apache-2.0.txt supplies the referenced terms. |
| Adapted | Task/index.tsx and Task/StatusGroup.tsx | LobeHub nested task accordion, totals, status counts, selection and view-all. Native disclosure controls replace the UI dependency. Parent inbox handles loading. |
| Adapted | Task/TaskItem.tsx and Task/useSidebarTaskGroups.ts | Replace store, router and identifiers with authorized runs, Matter names and local selection. Preserve upstream ordering for active work and include attention and history groups. |
| Integrated | AgentInbox, InboxFinding, ActivityWorkspace and Matter review | Existing NorthWrit inbox and evidence controls remain NorthWrit code. Task selection changes the review context only. |
| Newly implemented | AgentInbox selection and focus wiring, integration tests | Connect the adapted files to the currently visible runs. No new API, persistent browser storage or third-party runtime. |

The sidebar adds four adapted modules plus inbox wiring. No dependency or lockfile changes. Measure compressed route impact before distribution. Test the inbox flag on and off, status ordering, keyboard operation, exact Matter links and lost access before upgrading.

## Phase 6B.4 · My Agents

[AgentViewAll source at 326ed0c](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentViewAll) shares the license and maintenance owner above. This local evaluation adapts six upstream files and extracts their styles into one scoped stylesheet. No new runtime dependencies. The source size is about 13 KB before compilation. Compressed bundle impact remains unmeasured.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | AgentViewAll/AgentViewAllPage.tsx | Keep case and whitespace folding, title order and card/list rendering. Accept installed, authorized NorthWrit starters. Search the active preset, skills, publisher and scope. |
| Adapted | AgentViewAll/ListConfig.tsx | Use native buttons for the two view options and the upstream direction toggle. Keep display preferences in memory. |
| Adapted | AgentViewAll/AgentCard.tsx, AgentViewAll/AgentRow.tsx, AgentViewAll/directory.module.css | Extract card grid and row styles from the two components. Allow wrapping. Replace upstream chat routing and menus with NorthWrit actions. |
| Adapted | AgentViewAll/AgentCover.tsx, AgentViewAll/coverColor.ts | Retain eight textures and the stable ID-based pattern selection. Use local icons and theme colors. Exclude remote images and image sampling. |
| Integrated | StarterCatalog, StarterDetails, StarterLinks | Retain workspace and pilot restrictions, current draft or version, links to the Matter and preset editor, and separate recent activity. |
| Newly implemented | StarterCatalog directory switch, page and browser tests | Exercise only My Agents with the local inbox flag. Keep LexHub and the default directory unchanged. |

Upstream workspace membership, sharing, author metadata, pinned folders, marketplace recommendations and global stores are excluded. Do not infer those capabilities from directory visibility.

## Phase 6B.5 · Agent Builder welcome and suggestions

The two files below come from [LobeHub AgentBuilder at 326ed0c](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentBuilder). The local evaluation terms and NorthWrit web maintenance owner above apply. The adapted source adds about 3.2 KB before compilation with no new package dependencies. Measure the compressed route delta before distribution.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | AgentBuilder/AgentBuilderWelcome.tsx | Retain the welcome and three suggestions. Replace the upstream avatar, translation and conversation stores with a local icon, notice guidance and editor callback. |
| Adapted | AgentBuilder/SuggestionChips/index.tsx | Retain prompt cards, disabled behavior and prompt selection. Use native buttons, curated notice examples and a local callback. Exclude suggestion generation, tracking and refresh. |
| Integrated | NoticeTask, NoticeStudio, noticeProposal | Keep the existing local parser and the review, adjustment, test and save steps. The editor handles focus and protects nonempty text. |
| Newly implemented | NoticeTask selection guard, page and browser tests | Limit suggestion insertion to the empty editor. Test the default and opt-in paths, keyboard access, unsupported text and private draft continuity. |

The upstream conversation provider, model selector, file uploads, topic history and tool execution are outside this increment.

## Phase 6B.6 · Agents sidebar

These files come from [AgentSidebar](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentSidebar) and [NavPanel](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/NavPanel). The local evaluation terms and NorthWrit web maintenance owner above apply. No new package dependencies. Compressed bundle impact remains unmeasured.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | AgentSidebar/ProfileNav.tsx | Keep the grouped sections, headings and icon map, including the grouping from AgentProfileTabs/tabOptions.ts. Replace agent profile pages, translations and stores with the delivered Agents views. Remove the agent switcher. |
| Adapted | NavPanel/registry.ts, NavPanel/NavPanelPortal.tsx | Keep the owner checks, registration and cleanup that let a page supply the sidebar menu. Hold one menu and its title instead of a map keyed by route. |
| Adapted | NavPanel/SideBarHeaderLayout.tsx | Keep the back button and title, including components/BackButton.tsx. Always return to Assistant. Remove breadcrumbs, entity history and desktop insets. |
| Adapted | NavPanel/NavItem.tsx | Keep the icon, title, active state and title suffix. Render a Next.js link and close the sidebar after a choice on a phone. Remove row actions, context menus, loading states, title marquee and density settings. |
| Adapted | NavPanel/SideBarLayout.tsx | Keep the scrolling body and pinned footer. Render one labelled navigation landmark. Remove the header slot, skeletons and stored scroll offsets. |
| Adapted | NavPanel/navPanel.module.css | Extract the header, row and section styles from the components above. Use NorthWrit sidebar colours. Add an icon rail for the collapsed sidebar. |
| Integrated | AgentHome, ActivityWorkspace, AppSidebar | Existing routes, permissions, pending count and views remain NorthWrit code. |

Upstream topics, tasks, profile routes, permissions and global stores are excluded.

## Phase 6B.7 · Agent Builder pages

These files come from [agent/profile](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/routes/%28main%29/agent/profile), [AgentProfileTabs](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/AgentProfileTabs) and [ProfileEditor](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/ProfileEditor). The terms and maintenance owner above apply. No new package dependencies.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | AgentProfile/index.tsx, AgentProfile/profile.module.css | Keep the header, one page at a time, the shared editing session and the docked Builder. Replace stores, edit locks and lazy routes with NorthWrit form state. Follow the page on narrow screens instead of opening a drawer. |
| Adapted | AgentProfile/tabOptions.ts, AgentProfile/AgentProfileTabs.tsx | Keep the page list, URL per page and phone picker. List only pages with working NorthWrit settings. |
| Adapted | ProfileEditor/ItemRow.tsx, ProfileEditor/ToolListGroup.tsx, ProfileEditor/rows.module.css | Keep the icon tile, title, description, tag and divided list. Remove detail panels, folding, counts and add controls. |
| Adapted | AgentSidebar/ProfileNav.tsx | List the Builder pages under Agent Builder while it is open. |
| Integrated | NoticeStudio, NoticeTeam, AgentHome | Existing fields, validation, tests, versions and recovery remain NorthWrit code. |

Upstream engine, environment, credential, tool, market and sharing pages are excluded.

## Phase 6B.9 · Legal Teams

These files come from [the agent group pages](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/routes/%28main%29/group). The terms and maintenance owner above apply. No new package dependencies.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | AgentGroup/index.tsx | Keep the team page, one page per member and the tab kept in the address. Keep the team page mounted while a member is open. Remove stores, skeletons and the docked Builder. |
| Adapted | AgentGroup/ChromeTabs.tsx | Keep the scrolling tab row and the check that brings the current tab into view. Render links. Remove adding members. |
| Adapted | AgentGroup/GroupHeader.tsx, AgentGroup/GroupAvatar.tsx | Keep the avatar, large name and main action from GroupProfile, GroupHeader and MemberProfile/AgentHeader. Use icons. Remove renaming, uploads, model choice and menus. |
| Adapted | AgentGroup/GroupMember.tsx | Keep the member list with the reader included. Show it on the team page in working order. Remove adding, removing and sorting members. |
| Adapted | AgentGroup/group.module.css | Extract the styles from the files above. Use NorthWrit theme tokens. |
| Integrated | LegalTeam, NoticeTeam, AgentHome | Roles, choices, Matter access and the review itself remain NorthWrit code. |

Upstream group chat, topics, supervisor prompts, member settings, sharing and permissions are excluded.

## Phase 6B.10 · LexHub sections

These files come from [the Marketplace](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/Marketplace) and [its sidebar](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/routes/%28main%29/community/_layout/Sidebar). The terms and maintenance owner above apply. No new package dependencies.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | Marketplace/MarketNav.tsx, Marketplace/paths.ts | Keep one sidebar entry per catalog and a page address per listing. List Agents, Legal Skills and Installed, plus Apps and Connected Apps when switched on. |
| Adapted | Marketplace/CatalogHeader.tsx, Marketplace/CatalogLayout.tsx, Marketplace/MarketSection.tsx | Keep the title, description, search and counted groups. Keep the search in memory. Remove tabs, paging and imports. |
| Adapted | Marketplace/MarketListing.tsx | Combine FeaturedAgentCard, MarketAgentRow, SkillRow and MarketAgentAction. Open pages with links. Keep adding from the list, which opens the page. |
| Adapted | Marketplace/MarketDetail.tsx | Keep the back link, icon, state, actions and facts from AgentDetail and SkillDetail. Remove ratings, reviews, forks and prompt previews. |
| Adapted | Marketplace/market.module.css | Extract the styles from the files above. Use NorthWrit theme tokens. |
| Integrated | LexHubCatalog, StarterCatalog, AgentHome | Listings, pilot access, installation and setup status remain NorthWrit code. |

Upstream marketplace services, community content, install counts, connectors and MCP servers are excluded.

## Phase 6C.1 · Apps and approvals

These files come from [Marketplace Apps](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/Marketplace/Apps), [connector details](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/Connectors/ConnectorDetail), [the folder picker](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/ResourceManager/components) and [approvals](https://github.com/lobehub/lobehub/tree/326ed0c86e57784419516e01acfe9a60325da962/src/features/GlobalApprovalNotification). The terms and maintenance owner above apply. No new package dependencies.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | Apps/AppCatalog.tsx, Apps/AppRow.tsx, Apps/AppTile.tsx | Keep categories in two columns, the tile, name, summary and one action per row, and the connected-only view. Open pages with links. Remove search, paging and channels. |
| Adapted | Apps/AppDetail.tsx, Apps/MarketCard.tsx | Keep the back link, tile, name, Connected pill, action, cards and Information. Remove the capability and visibility switches. |
| Adapted | Apps/ConnectorAccounts.tsx | From ConnectorAccounts. Keep the account row, its error and the empty state. Show only the reader's account. Settings connects and removes it. |
| Adapted | Apps/ToolPermissionRow.tsx | Keep one permission per tool, read-only without the right to manage. Label the choices. Remove "auto", because every send needs approval. |
| Adapted | Apps/FolderTree.tsx | From FolderTree, MoveToFolderModal and WorkingDirectory/NewFolderInput. Keep choosing a folder and naming a new one inline. Use radio buttons. Remove nesting, because Google lists folders flat. Create nothing before approval. |
| Adapted | Approval/ApprovalCard.tsx | Keep who asks, the link to the source, the request, the details and the action bar. Remove tabs, collapse and the chat stores. |
| Adapted | Approval/ApprovalActions.tsx | From Tool/Detail/Intervention/ApprovalActions. Keep numbered choices and Submit. Choose nothing at first. Remove remembered approval, auto-run and page-wide shortcuts. |
| Adapted | Apps/apps.module.css, Approval/approval.module.css | Extract the styles from the files above. Use NorthWrit theme tokens. |
| Integrated | DriveApp, ReportFilings, useReportFilings | Permission, reports, checks, sending and recovery are NorthWrit code. |

## Phase 6B.11 · Agent permissions

The Tools page follows `src/routes/(main)/agent/profile/features/ToolsEditor/index.tsx` and reuses ToolListGroup and ItemRow. NoticeTools holds the operations and is NorthWrit code.

The Versions page adapts `src/features/AgentOwnedSkillModal/VersionTimeline.tsx` as `AgentProfile/VersionTimeline.tsx` and `versions.module.css`. It takes actions and states from NorthWrit and uses plain styles in place of Lobe UI and StyleX. NoticeVersions and VersionComparison are NorthWrit code.

`AgentTasks/` holds the schedule form and row. `SchedulerForm.tsx` adapts `src/features/AgentTasks/AgentTaskDetail/scheduler/SchedulerForm.tsx` and its `CronConfig.ts`. `ScheduledTaskRow.tsx` and `scheduleText.ts` adapt `src/features/AgentTasks/ScheduledTaskTable/ScheduledTaskRow.tsx`, `ScheduleStateCell.tsx` and `scheduler/helpers.ts`. They use native controls, a stored local time in place of a cron pattern, and no hourly option. RunSchedules and FirmSetups are NorthWrit code.

The Permissions page reuses the files above. No new upstream files or package dependencies.

| Classification | Files | Changes |
| --- | --- | --- |
| Adapted | ProfileEditor/ItemRow.tsx | Add the control slot at the end of a row, as upstream rows have for switches. |
| Adapted | AgentSidebar/ProfileNav.tsx | List Permissions above Resources for people who can change them. |
| Integrated | AgentPermissions, AgentHome | The policy, its history and enforcement are NorthWrit code. |
