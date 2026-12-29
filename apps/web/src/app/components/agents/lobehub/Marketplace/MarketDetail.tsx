// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { ChevronLeftIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode, Ref } from 'react';

import styles from './market.module.css';

export const BackLink = ({ children, href }: { children: ReactNode; href: string }) => (
  <Link className={styles.back} href={href}>
    <ChevronLeftIcon aria-hidden size={16} />
    {children}
  </Link>
);

interface MarketDetailProps {
  actions?: ReactNode;
  back: { href: string; title: string };
  children: ReactNode;
  description: string;
  headingRef?: Ref<HTMLHeadingElement>;
  icon: LucideIcon;
  /** Whether I have it. Leave out for a listing that is not added on its own. */
  status?: { active: boolean; label: string };
  title: string;
}

/** A listing's page: a way back, its icon, name, state and actions, then its sections. */
const MarketDetail = ({
  actions,
  back,
  children,
  description,
  headingRef,
  icon: Icon,
  status,
  title,
}: MarketDetailProps) => (
  <article aria-label={title} className={styles.frame}>
    <div>
      <BackLink href={back.href}>{back.title}</BackLink>
      <header className={styles.detailHeader}>
        <span aria-hidden className={styles.tile} data-size="hero">
          <Icon size={30} />
        </span>
        <div className={styles.detailTitle}>
          <div className={styles.titleRow}>
            <h2 className={styles.heading} ref={headingRef} tabIndex={-1}>
              {title}
            </h2>
            {status && (
              <span className={styles.status} data-active={status.active}>
                {status.label}
              </span>
            )}
          </div>
          <p className="text-muted-foreground">{description}</p>
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </header>
    </div>
    {children}
  </article>
);

/** Labelled facts about a listing. */
export const MarketFacts = ({ facts }: { facts: [label: string, value: ReactNode][] }) => (
  <dl className={styles.facts}>
    {facts.map(([label, value]) => (
      <div key={label}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

export default MarketDetail;
