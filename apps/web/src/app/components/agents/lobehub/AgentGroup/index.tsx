// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { ReactNode } from 'react';

import ChromeTabs, { type ChromeTabItem } from './ChromeTabs';
import styles from './group.module.css';

interface GroupProfileProps {
  activeId: string;
  /** The team page. It stays mounted so its search and scroll target survive a visit to a member. */
  group: ReactNode;
  groupId: string;
  member?: ReactNode;
  notice?: ReactNode;
  tabs: ChromeTabItem[];
  tabsLabel: string;
}

/** The team page and one page per member, behind a row of tabs. */
const GroupProfile = ({
  activeId,
  group,
  groupId,
  member,
  notice,
  tabs,
  tabsLabel,
}: GroupProfileProps) => (
  <div className="agent-studio">
    <ChromeTabs activeId={activeId} items={tabs} label={tabsLabel} />
    {notice}
    <div className={styles.page} hidden={activeId !== groupId}>
      {group}
    </div>
    {activeId !== groupId && <div className={styles.page}>{member}</div>}
  </div>
);

export default GroupProfile;
