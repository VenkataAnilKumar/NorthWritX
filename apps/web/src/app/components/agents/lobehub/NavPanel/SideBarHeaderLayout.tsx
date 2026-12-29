// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { ChevronLeftIcon } from 'lucide-react';
import Link from 'next/link';

import styles from './navPanel.module.css';

interface BackButtonProps {
  onClick?: () => void;
  to: string;
}

export const BackButton = ({ onClick, to }: BackButtonProps) => (
  <Link
    aria-label="Back to main menu"
    className={styles.back}
    href={to}
    title="Back to main menu"
    onClick={onClick}
  >
    <ChevronLeftIcon aria-hidden size={18} />
  </Link>
);

interface SideBarHeaderLayoutProps {
  backTo: string;
  left: string;
  onBack?: () => void;
}

const SideBarHeaderLayout = ({ backTo, left, onBack }: SideBarHeaderLayoutProps) => (
  <div className={styles.header}>
    <BackButton to={backTo} onClick={onBack} />
    <span className={styles.headerTitle} data-slot="sidebar-heading">
      {left}
    </span>
  </div>
);

export default SideBarHeaderLayout;
