// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import type { LucideIcon } from 'lucide-react';
import {
  BookOpenIcon,
  BotIcon,
  InboxIcon,
  ListTodoIcon,
  ShieldCheckIcon,
  StampIcon,
  UsersIcon,
  WrenchIcon,
} from 'lucide-react';
import { Fragment } from 'react';

import {
  AGENT_PROFILE_TABS,
  type AgentProfileTab,
  buildAgentProfileTabPath,
} from '../AgentProfile/tabOptions';
import NavItem from '../NavPanel/NavItem';
import styles from '../NavPanel/navPanel.module.css';
import SideBarLayout from '../NavPanel/SideBarLayout';

const TAB_ICONS = {
  approvals: StampIcon,
  builder: WrenchIcon,
  inbox: InboxIcon,
  mine: BotIcon,
  permissions: ShieldCheckIcon,
  resources: BookOpenIcon,
  runs: ListTodoIcon,
  teams: UsersIcon,
} satisfies Record<string, LucideIcon>;

type AgentTab = keyof typeof TAB_ICONS;

// List a section only once its workflow is delivered.
const AGENT_TAB_GROUPS: { key: string; label?: string; tabs: AgentTab[] }[] = [
  { key: 'general', tabs: ['inbox'] },
  { key: 'setup', label: 'Agents', tabs: ['mine', 'builder', 'teams'] },
  { key: 'work', label: 'Work', tabs: ['runs', 'approvals'] },
];

interface ProfileNavProps {
  active: string;
  labels: Record<AgentTab, string>;
  /** Lists Permissions for people who can change them. */
  manage?: boolean;
  pendingCount?: number;
  /** The open Builder page. The Builder pages are listed while one is open. */
  profileTab?: AgentProfileTab;
  /** Shared setups waiting for an administrator. */
  reviewCount?: number;
  /** Schedules that stopped and need their owner. */
  stoppedCount?: number;
}

const ProfileNav = ({ active, labels, manage, pendingCount, profileTab, reviewCount, stoppedCount }: ProfileNavProps) => {
  const renderItem = (tab: AgentTab) => {
    const pending = { approvals: pendingCount, permissions: reviewCount || undefined, runs: stoppedCount || undefined }[tab as string];
    return (
      <NavItem
        active={tab === active && !(tab === 'builder' && profileTab)}
        description={pending === undefined ? undefined : tab === 'runs' ? `${pending} stopped` : `${pending} pending`}
        href={`/agents?view=${tab}`}
        icon={TAB_ICONS[tab]}
        key={tab}
        slots={{ titleSuffix: pending ? <span className={styles.count}>{pending}</span> : undefined }}
        title={labels[tab]}
      />
    );
  };

  return (
    <SideBarLayout
      label="Agents sections"
      body={AGENT_TAB_GROUPS.map((group) => (
        <div
          aria-label={group.label}
          className={styles.group}
          key={group.key}
          role={group.label ? 'group' : undefined}
        >
          {group.label && (
            <span aria-hidden className={styles.heading}>
              {group.label}
            </span>
          )}
          {group.tabs.map((tab) => (
            <Fragment key={tab}>
              {renderItem(tab)}
              {tab === 'builder' && profileTab && (
                <div aria-label={labels.builder} className={styles.nested} role="group">
                  {AGENT_PROFILE_TABS.map(({ icon, label, value }) => (
                    <NavItem
                      active={value === profileTab}
                      href={buildAgentProfileTabPath(value)}
                      icon={icon}
                      key={value}
                      title={label}
                    />
                  ))}
                </div>
              )}
            </Fragment>
          ))}
        </div>
      ))}
      footer={
        <>
          {manage && renderItem('permissions')}
          {renderItem('resources')}
        </>
      }
    />
  );
};

export default ProfileNav;
