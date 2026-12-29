// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { ReactNode } from 'react';

import styles from './navPanel.module.css';

interface SidebarLayoutProps {
  body: ReactNode;
  /** Pinned under the scrolling body. */
  footer?: ReactNode;
  label: string;
}

const SideBarLayout = ({ body, footer, label }: SidebarLayoutProps) => (
  <nav aria-label={label} className={styles.layout}>
    <div className={styles.body}>{body}</div>
    {footer && <div className={styles.footer}>{footer}</div>}
  </nav>
);

export default SideBarLayout;
