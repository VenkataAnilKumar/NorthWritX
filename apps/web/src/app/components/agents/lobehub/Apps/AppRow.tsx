// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import styles from './apps.module.css';
import AppTile from './AppTile';

interface AppRowProps {
  action?: ReactNode;
  children?: ReactNode;
  /** Opens the app's page. Leave out for a row that has no page. */
  href?: string;
  icon: LucideIcon;
  name: string;
  summary: ReactNode;
}

/**
 * One catalog cell: the app's tile, name and what it does, and one action at
 * the end. The row itself opens the app's page; the action keeps its clicks to
 * itself.
 */
const AppRow = ({ action, children, href, icon, name, summary }: AppRowProps) => (
  <li aria-label={name}>
    <div className={styles.row} data-open={!!href}>
      <AppTile icon={icon} size={40} />
      <span className={styles.text}>
        {href ? (
          <Link className={styles.name} href={href}>
            {name}
          </Link>
        ) : (
          <span className={styles.name}>{name}</span>
        )}
        <span className={styles.summary}>{summary}</span>
      </span>
      {action && <span className={styles.action}>{action}</span>}
    </div>
    {children && <div className={styles.below}>{children}</div>}
  </li>
);

export default AppRow;
