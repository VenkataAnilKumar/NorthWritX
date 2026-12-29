// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';

import styles from './group.module.css';

export interface ChromeTabItem {
  href: string;
  icon: LucideIcon;
  id: string;
  title: string;
}

interface ChromeTabsProps {
  activeId: string;
  items: ChromeTabItem[];
  label: string;
}

const ChromeTabs = ({ activeId, items, label }: ChromeTabsProps) => {
  const containerRef = useRef<HTMLElement>(null);

  // The row scrolls sideways on a phone, so a link can open a tab that is out of sight.
  useEffect(() => {
    const container = containerRef.current;
    const activeTab = container?.querySelector('[aria-current="page"]');
    if (!container || !activeTab) return;

    const containerRect = container.getBoundingClientRect();
    const tabRect = activeTab.getBoundingClientRect();
    const isVisible = tabRect.left >= containerRect.left && tabRect.right <= containerRect.right;

    if (!isVisible) activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  return (
    <nav aria-label={label} className={styles.tabs} ref={containerRef}>
      {items.map(({ href, icon: Icon, id, title }) => (
        <Link
          aria-current={id === activeId ? 'page' : undefined}
          className={styles.tab}
          href={href}
          key={id}
          scroll={false}
        >
          <Icon aria-hidden size={16} />
          {title}
        </Link>
      ))}
    </nav>
  );
};

export default ChromeTabs;
