// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { ArrowUpRightIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import AppTile from '../Apps/AppTile';
import styles from './approval.module.css';

interface ApprovalCardProps {
  actions: ReactNode;
  children: ReactNode;
  /** What led to this request, shown above the details. */
  context: ReactNode;
  icon: LucideIcon;
  /** Opens where the request came from. */
  source: { href: string; label: string };
  subtitle: string;
  title: string;
  /** Who is asking. */
  who: string;
}

/** One request waiting for a decision: who asks, for what, the exact details, then the choice. */
const ApprovalCard = ({
  actions,
  children,
  context,
  icon,
  source,
  subtitle,
  title,
  who,
}: ApprovalCardProps) => (
  <article aria-label={title} className={styles.card}>
    <div className={styles.header}>
      <AppTile icon={icon} size={28} />
      <div className={styles.headerSubtitle}>
        <span>{who}</span> {subtitle}
      </div>
      <Link aria-label={source.label} className={styles.open} href={source.href} title={source.label}>
        <ArrowUpRightIcon aria-hidden size={16} />
      </Link>
    </div>
    <div className={styles.requestContext}>
      <h4 className={styles.headerTitle}>{title}</h4>
      <div className={styles.request}>{context}</div>
    </div>
    <div className={styles.content}>{children}</div>
    <div className={styles.actions}>{actions}</div>
  </article>
);

export default ApprovalCard;
