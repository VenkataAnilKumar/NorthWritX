// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { memo, useCallback } from 'react';

import { agentName } from '../../ActivityWorkspace';
import type { TaskGroupItem } from './useSidebarTaskGroups';

type TaskRow = TaskGroupItem['tasks'][number];

interface TaskItemProps {
  active?: boolean;
  select: (id: string) => void;
  task: TaskRow;
}

const TaskItem = memo<TaskItemProps>(({ task, active, select }) => {
  const handleClick = useCallback(() => {
    select(task.id);
  }, [select, task.id]);

  const hasName = Boolean(task.matter?.trim());
  const displayTitle = hasName ? task.matter : agentName(task);

  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      className="w-full rounded-lg px-3 py-2 text-left hover:bg-app-surface-hover aria-current:bg-[var(--workspace-selection)]"
      title={displayTitle}
      onClick={handleClick}
    >
      <span className="block text-[13px] font-medium">{displayTitle}</span>
      <span className="block text-xs text-muted-foreground">
        {agentName(task)} · <time dateTime={task.created_at}>{new Date(task.created_at).toLocaleString()}</time>
      </span>
    </button>
  );
});

TaskItem.displayName = 'TaskItem';

export default TaskItem;
