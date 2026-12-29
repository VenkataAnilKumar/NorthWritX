// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { useMemo } from 'react';

import type { LibraryRun } from '@northwrit/contracts';

const STATUS_ORDER = ['needsInput', 'backlog', 'running', 'attention', 'completed', 'history'] as const;
type Status = typeof STATUS_ORDER[number];
export type TaskGroupItem = { key: Status; tasks: LibraryRun[] };

function status(row: LibraryRun): Status {
  if (row.pending) return 'needsInput';
  switch (row.status) {
    case 'queued': return 'backlog';
    case 'running': return 'running';
    case 'failed':
    case 'partial': return 'attention';
    case 'completed': return 'completed';
    default: return 'history';
  }
}

/** The agent sidebar's non-empty status groups, in panel order. */
export const useSidebarTaskGroups = (rows: LibraryRun[]) => {
  const taskGroups = useMemo(() => {
    const buckets = new Map<Status, TaskGroupItem>();
    for (const task of rows) {
      const key = status(task);
      if (!buckets.has(key)) buckets.set(key, { key, tasks: [] });
      buckets.get(key)!.tasks.push(task);
    }
    return Array.from(buckets.values());
  }, [rows]);

  const groups = useMemo(() => {
    const map = new Map(taskGroups.map((g) => [g.key, g]));
    return STATUS_ORDER.map((key) => map.get(key)).filter(
      (g): g is TaskGroupItem => !!g && g.tasks.length > 0,
    );
  }, [taskGroups]);

  return { groups };
};
