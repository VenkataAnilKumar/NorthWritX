// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { memo, type ReactNode } from 'react';

import styles from './sidebar.module.css';

export interface NavItemSlots {
  /** Passive status after the title. Clicking it still selects the row. */
  titleSuffix?: ReactNode;
}

export interface NavItemProps {
  active?: boolean;
  /** Spoken status. The suffix itself is hidden from assistive technology. */
  description?: string;
  href: string;
  icon: LucideIcon;
  slots?: NavItemSlots;
  title: string;
}

const NavItem = memo<NavItemProps>(({ active, description, href, icon: Icon, slots, title }) => {
  const { titleSuffix } = slots || {};

  return (
    <Link
      aria-current={active ? 'page' : undefined}
      aria-description={description}
      className={styles.item}
      href={href}
    >
      <span aria-hidden className={styles.icon}>
        <Icon size={18} />
      </span>
      <span className={styles.title}>{title}</span>
      {titleSuffix && <span aria-hidden="true">{titleSuffix}</span>}
    </Link>
  );
});

NavItem.displayName = 'NavItem';

export default NavItem;
