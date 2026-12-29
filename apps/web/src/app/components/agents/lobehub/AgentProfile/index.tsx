// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { BotMessageSquareIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';

import AgentProfileTabs from './AgentProfileTabs';
import styles from './profile.module.css';
import { AGENT_PROFILE_TABS, type AgentProfileTab } from './tabOptions';

interface AgentProfileViewProps {
  active: AgentProfileTab;
  /** The Agent Builder panel, docked beside the page. It stays mounted while closed. */
  builder: ReactNode;
  builderOpen: boolean;
  disabled?: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  name: string;
  notice?: ReactNode;
  onToggleBuilder: () => void;
  /** Every page shares one editing session, so all stay mounted and one is shown. */
  pages: Record<AgentProfileTab, ReactNode>;
  status: ReactNode;
}

const AgentProfileView = ({
  active,
  builder,
  builderOpen,
  disabled,
  headingRef,
  name,
  notice,
  onToggleBuilder,
  pages,
  status,
}: AgentProfileViewProps) => {
  const tab = AGENT_PROFILE_TABS.find(({ value }) => value === active)!;

  return (
    <div className="agent-studio">
      <div className={styles.header}>
        <span className={styles.name}>{name}</span>
        {status}
        <AgentProfileTabs active={active} />
        <button
          aria-controls="agent-builder-panel"
          aria-expanded={builderOpen}
          className="agent-chip ms-auto"
          disabled={disabled}
          type="button"
          onClick={onToggleBuilder}
        >
          <BotMessageSquareIcon aria-hidden size={16} />
          {builderOpen ? 'Hide description' : 'Describe changes'}
        </button>
      </div>
      <div className={styles.columns} data-open={builderOpen}>
        <section aria-labelledby="agent-profile-title" className={styles.page}>
          <header>
            <h2 className={styles.title} id="agent-profile-title" ref={headingRef} tabIndex={-1}>
              {tab.label}
            </h2>
            <p className="text-muted-foreground">{tab.description}</p>
          </header>
          {notice}
          {AGENT_PROFILE_TABS.map(({ value }) => (
            <div className={styles.content} hidden={value !== active} key={value}>
              {pages[value]}
            </div>
          ))}
        </section>
        <aside
          aria-label="Describe agent"
          className={styles.builder}
          hidden={!builderOpen}
          id="agent-builder-panel"
        >
          {builder}
        </aside>
      </div>
    </div>
  );
};

export default AgentProfileView;
