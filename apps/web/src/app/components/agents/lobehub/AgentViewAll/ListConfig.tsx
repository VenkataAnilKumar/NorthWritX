/* Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
 * Modified for NorthWrit. See ../README.md and ../LICENSE. */
import { ArrowUpNarrowWide, ArrowDownWideNarrow, LayoutGrid, LayoutList } from 'lucide-react';
import { memo } from 'react';

export type ViewMode = 'card' | 'list';
export type Options = { orderDirection: 'asc' | 'desc' };
interface ListConfigProps {
  options: Options;
  setOptions: (updater: (prev: Options) => Options) => void;
  setViewMode: (mode: ViewMode) => void;
  sortable: boolean;
  viewMode: ViewMode;
}

const ListConfig = memo<ListConfigProps>(
  ({ options, setOptions, setViewMode, sortable, viewMode }) => {
    const Order = options.orderDirection === 'asc' ? ArrowUpNarrowWide : ArrowDownWideNarrow;
    return (
      <div role="group" aria-label="Agent directory display" className="flex flex-wrap items-center gap-2">
        {[
          { icon: LayoutList, key: 'list', label: 'List' },
          { icon: LayoutGrid, key: 'card', label: 'Cards' },
        ].map(({ icon: Icon, key, label }) => (
          <button type="button" className="agent-chip aria-pressed:bg-[var(--workspace-selection)]"
            key={key} aria-pressed={viewMode === key} onClick={() => setViewMode(key as ViewMode)}>
            <Icon size={15} aria-hidden /> {label}
          </button>
        ))}
        {sortable && (
          <button type="button" className="agent-chip ms-auto"
              onClick={() => {
                setOptions((prev) => ({
                  ...prev,
                  orderDirection: prev.orderDirection === 'asc' ? 'desc' : 'asc',
                }));
              }}
          >
            <Order size={15} aria-hidden /> Name {options.orderDirection === 'asc' ? 'A–Z' : 'Z–A'}
          </button>
        )}
      </div>
    );
  },
);

ListConfig.displayName = 'AgentViewAllListConfig';

export default ListConfig;
