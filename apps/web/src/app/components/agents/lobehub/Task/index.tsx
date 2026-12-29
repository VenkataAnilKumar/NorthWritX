// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import type { LibraryRun } from '@northwrit/contracts';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { memo, useMemo } from 'react';

import StatusGroup from './StatusGroup';
import { useSidebarTaskGroups } from './useSidebarTaskGroups';

interface TaskListProps {
  rows: LibraryRun[];
  taskId: string;
  select: (id: string) => void;
  handleViewAll: () => void;
}

const TaskList = memo<TaskListProps>(({ rows, taskId, select, handleViewAll }) => {
  const { groups: orderedGroups } = useSidebarTaskGroups(rows);

  const totalTasks = useMemo(
    () => orderedGroups.reduce((acc, g) => acc + g.tasks.length, 0),
    [orderedGroups],
  );

  const titleNode = (
    <span className="flex items-center gap-2 font-medium">
      <ChevronDown size={15} aria-hidden className="-rotate-90 group-open/tasks:rotate-0" />
      Tasks
      {totalTasks > 0 && (
        <span className="text-xs text-muted-foreground">{totalTasks}</span>
      )}
    </span>
  );

  const actionNode = (
    <button type="button" aria-label="Return to inbox list" className="absolute end-3 top-3 rounded-lg p-2 hover:bg-app-surface-hover"
      onClick={handleViewAll}>
      <ArrowRight size={16} aria-hidden />
    </button>
  );

  return (
    <nav aria-label="Review tasks" className="relative min-w-0 rounded-xl bg-app-surface-hover p-3 @3xl:w-40 @3xl:shrink-0 @3xl:has-[>details[open]]:w-64">
      <details open className="group/tasks">
        <summary className="me-10 cursor-pointer list-none py-2">{titleNode}</summary>
        {orderedGroups.length === 0 ? (
          <p>No matching tasks</p>
        ) : (
          <div className="space-y-0.5">
            {orderedGroups.map((group) => (
              <StatusGroup group={group} key={group.key} taskId={taskId} select={select} />
            ))}
          </div>
        )}
      </details>
      {actionNode}
    </nav>
  );
});

TaskList.displayName = 'TaskList';

export default TaskList;
