// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { ReactNode, Ref } from 'react';

import styles from './sidebar.module.css';

interface SidebarLayoutProps {
  body: ReactNode;
  /** Pinned under the scrolling body. */
  footer?: ReactNode;
  label: string;
  ref?: Ref<HTMLElement>;
}

const SideBarLayout = ({ body, footer, label, ref }: SidebarLayoutProps) => (
  <nav aria-label={label} className={styles.layout} ref={ref}>
    <div className={styles.body}>{body}</div>
    {footer && <div className={styles.footer}>{footer}</div>}
  </nav>
);

export default SideBarLayout;
