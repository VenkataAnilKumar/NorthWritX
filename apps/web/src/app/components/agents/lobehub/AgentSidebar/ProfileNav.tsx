// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import type { LucideIcon } from 'lucide-react';
import {
  BookOpenIcon,
  BotIcon,
  InboxIcon,
  ListTodoIcon,
  StampIcon,
  UsersIcon,
  WrenchIcon,
} from 'lucide-react';
import type { Ref } from 'react';

import NavItem from './NavItem';
import SideBarLayout from './SideBarLayout';
import styles from './sidebar.module.css';

const TAB_ICONS = {
  approvals: StampIcon,
  builder: WrenchIcon,
  inbox: InboxIcon,
  mine: BotIcon,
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
  pendingCount?: number;
  ref?: Ref<HTMLElement>;
}

const ProfileNav = ({ active, labels, pendingCount, ref }: ProfileNavProps) => {
  const renderItem = (tab: AgentTab) => {
    const pending = tab === 'approvals' ? pendingCount : undefined;
    return (
      <NavItem
        active={tab === active}
        description={pending === undefined ? undefined : `${pending} pending`}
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
      ref={ref}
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
          {group.tabs.map(renderItem)}
        </div>
      ))}
      footer={renderItem('resources')}
    />
  );
};

export default ProfileNav;
