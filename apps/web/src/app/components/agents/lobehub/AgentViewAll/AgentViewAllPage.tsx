/* Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
 * Modified for NorthWrit. See ../README.md and ../LICENSE. */
'use client';

import { useCallback, useState, type ReactNode } from 'react';
import AgentCard, { AgentCardGrid, type SidebarAgentItem } from './AgentCard';
import AgentRow from './AgentRow';
import ListConfig, { type Options, type ViewMode } from './ListConfig';

export function filterAgentItems(items: SidebarAgentItem[], keyword: string, presetName?: string) {
  const fold = (value?: string | null) => value?.toLowerCase().replaceAll(/\s+/g, '') ?? '';
  const query = fold(keyword);
  const matched = query
    ? items.filter(
        (item) =>
          fold(item.name).includes(query) ||
          fold(item.skill).includes(query) ||
          fold(item.purpose).includes(query) ||
          [item.scope, item.publisher, item.id, item.id === 'contract-notice@1' ? presetName : '']
            .some((field) => fold(field).includes(query)),
      )
    : items;

  return matched;
}

export function AgentViewAllPage({ items, children }: {
  items: SidebarAgentItem[];
  children: (item: SidebarAgentItem) => ReactNode;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>('card');
  const [options, setOptions] = useState<Options>({ orderDirection: 'asc' });
  const { orderDirection } = options;
  const direction = orderDirection === 'asc' ? 1 : -1;
  const filteredItems = [...items].sort((a, b) => direction * a.name.localeCompare(b.name));

  const renderCard = useCallback(
    (item: SidebarAgentItem) => (
      <AgentCard
        item={item}
        key={item.id}
      >{children(item)}</AgentCard>
    ),
    [children],
  );

  const renderRow = useCallback(
    (item: SidebarAgentItem) => (
      <AgentRow
        item={item}
        key={item.id}
      >{children(item)}</AgentRow>
    ),
    [children],
  );

  if (!items.length) return null;
  return (
    <>
      <ListConfig options={options} setOptions={setOptions} setViewMode={setViewMode}
        sortable={items.length > 1} viewMode={viewMode} />
      {viewMode === 'card' ? (
        <AgentCardGrid>{filteredItems.map(renderCard)}</AgentCardGrid>
      ) : (
        <div className="grid gap-3">{filteredItems.map(renderRow)}</div>
      )}
    </>
  );
}
