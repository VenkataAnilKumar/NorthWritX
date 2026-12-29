// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { CheckIcon, PlusIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import styles from './market.module.css';

interface MarketAgentActionProps {
  added: boolean;
  disabled?: boolean;
  onAdd: () => void;
  title: string;
}

/** "+" that adds an agent to mine, or "Added" once I have it. */
export const MarketAgentAction = ({ added, disabled, onAdd, title }: MarketAgentActionProps) =>
  added ? (
    <span className={styles.added}>
      <CheckIcon aria-hidden size={15} />
      Added
    </span>
  ) : (
    <button
      aria-label={`Add to My Agents · ${title}`}
      className={styles.add}
      disabled={disabled}
      title="Add to My Agents"
      type="button"
      onClick={onAdd}
    >
      <PlusIcon aria-hidden size={18} />
    </button>
  );

interface ListingProps {
  action?: ReactNode;
  author: string;
  description: string;
  href: string;
  icon: LucideIcon;
  title: string;
}

/** An agent as a card: its icon and action, then name, publisher, purpose and skill. */
export const MarketAgentCard = ({
  action,
  author,
  description,
  href,
  icon: Icon,
  skill,
  title,
}: ListingProps & { skill: string }) => (
  <article aria-label={title} className={styles.card}>
    <div className={styles.cardHead}>
      <span aria-hidden className={styles.tile} data-size="card">
        <Icon size={22} />
      </span>
      {action}
    </div>
    <div>
      <Link className={styles.open} href={href}>
        {title}
      </Link>
      <p className={styles.small}>by {author}</p>
    </div>
    <p className="text-muted-foreground">{description}</p>
    <p className={styles.small}>Skill · {skill}</p>
  </article>
);

/** A listing as a row that opens its page, with what can be done from the list at the end. */
export const MarketRow = ({
  action,
  author,
  children,
  description,
  href,
  icon: Icon,
  title,
}: ListingProps & { children?: ReactNode }) => (
  <li className={styles.row}>
    <div className={styles.rowMain}>
      <span aria-hidden className={styles.tile}>
        <Icon size={18} />
      </span>
      <div className={styles.text}>
        <p>
          <Link className={styles.open} href={href}>
            {title}
          </Link>{' '}
          <span className={styles.small}>by {author}</span>
        </p>
        <p className="text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
    {children && <div className={styles.rowActions}>{children}</div>}
  </li>
);

