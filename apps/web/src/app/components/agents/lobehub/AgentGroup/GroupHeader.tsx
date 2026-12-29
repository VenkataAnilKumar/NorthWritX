// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';

import GroupAvatar from './GroupAvatar';
import styles from './group.module.css';

interface GroupHeaderProps {
  /** The main action for the whole team. */
  action?: ReactNode;
  description: string;
  headingRef?: Ref<HTMLHeadingElement>;
  icons: LucideIcon[];
  tag: string;
  title: string;
}

/** The avatar, name and main action at the top of a team or member page. */
const GroupHeader = ({ action, description, headingRef, icons, tag, title }: GroupHeaderProps) => (
  <header className={styles.header}>
    <GroupAvatar icons={icons} />
    <div>
      <h2 className={styles.title} ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <p className="text-muted-foreground">{description}</p>
    </div>
    <div className={styles.actions}>
      {action}
      <span className={styles.tag}>{tag}</span>
    </div>
  </header>
);

export default GroupHeader;
