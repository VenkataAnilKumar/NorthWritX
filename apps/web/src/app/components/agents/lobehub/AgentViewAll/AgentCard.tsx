/* Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
 * Modified for NorthWrit. See ../README.md and ../LICENSE. */
import { memo, type ReactNode } from 'react';
import type { agentStarters } from '../../starters';
import AgentCover from './AgentCover';
import cardStyles from './directory.module.css';

const COVER_HEIGHT = 80;
const AVATAR_SIZE = 56;
/** Badge-wall grid wrapper. */
export const AgentCardGrid = memo<{ children: ReactNode }>(({ children }) => (
  <div className={cardStyles.grid}>{children}</div>
));

AgentCardGrid.displayName = 'AgentCardGrid';

export type SidebarAgentItem = ReturnType<typeof agentStarters>[number];
export interface AgentCardProps {
  item: SidebarAgentItem;
  children: ReactNode;
}

const AgentCard = memo<AgentCardProps>(({ item, children }) => {
  const { id, purpose: description, name: displayTitle, skill: roleTag, icon: Icon } = item;
  const coverColor = id === 'contract-notice@1' ? 'var(--workspace-primary)' : '#42658c';

  return (
    <article className={`agent-paper ${cardStyles.card}`}>
      <div className={cardStyles.cover}>
        <AgentCover agentId={id} color={coverColor} height={COVER_HEIGHT} />
      </div>
      <span className={cardStyles.avatarRing}>
        <span className="grid place-items-center" style={{ width: AVATAR_SIZE - 6, height: AVATAR_SIZE - 6 }}>
          <Icon size={24} aria-hidden />
        </span>
      </span>
      <div className={cardStyles.nameRow}>
        <h3 className={cardStyles.name}>{displayTitle}</h3>
      </div>
      <div className={cardStyles.roleRow}>
        {roleTag ? (
          <span className="text-[13px] text-muted-foreground" title={roleTag}>
            {roleTag}
          </span>
        ) : null}
      </div>
      <div className={cardStyles.description}>{description}</div>
      <div className={cardStyles.owner}>{item.publisher} · {id}</div>
      {children}
    </article>
  );
});

AgentCard.displayName = 'AgentCard';

export default AgentCard;
