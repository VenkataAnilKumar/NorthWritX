/* Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
 * Modified for NorthWrit. See ../README.md and ../LICENSE. */
import { memo } from 'react';
import type { AgentCardProps } from './AgentCard';
import styles from './directory.module.css';

export const NAME_COL_WIDTH = 240;
export const ROLE_COL_WIDTH = 200;

const AgentRow = memo<AgentCardProps>(({ item, children }) => {
  const { name: displayTitle, skill: role, purpose: description, icon: Icon } = item;
  return (
    <article className={`agent-paper ${styles.row}`}>
      <div className="flex flex-wrap items-center gap-3 py-2">
        <Icon size={20} aria-hidden />
        <h3 style={{ flex: '1 1 ' + NAME_COL_WIDTH + 'px' }} className="font-semibold">{displayTitle}</h3>
        <span style={{ flex: '1 1 ' + ROLE_COL_WIDTH + 'px' }} className="text-muted-foreground">{role}</span>
        <p className="min-w-0 flex-[2_1_260px]">{description}</p>
      </div>
      <p className="text-xs text-muted-foreground">{item.publisher} · {item.id}</p>
      {children}
    </article>
  );
});

AgentRow.displayName = 'AgentRow';

export default AgentRow;
