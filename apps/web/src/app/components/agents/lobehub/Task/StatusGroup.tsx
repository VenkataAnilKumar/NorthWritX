// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { ChevronDown } from 'lucide-react';
import { memo } from 'react';
import type { TaskGroupItem } from './useSidebarTaskGroups';

import TaskItem from './TaskItem';

const STATUS_META = {
  backlog: 'Queued',
  needsInput: 'Pending approvals',
  running: 'In progress',
  attention: 'Needs attention',
  completed: 'Completed',
  history: 'History',
};

interface StatusGroupProps {
  group: TaskGroupItem;
  taskId: string;
  select: (id: string) => void;
}

const StatusGroup = memo<StatusGroupProps>(({ group, taskId, select }) => {
  const meta = STATUS_META[group.key];
  if (!meta) return null;

  return (
    <details open className="group/status">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-1 py-2 text-[13px] text-muted-foreground">
        <ChevronDown size={14} aria-hidden className="-rotate-90 group-open/status:rotate-0" />
        {meta}
        <span className="ms-auto text-xs">{group.tasks.length}</span>
      </summary>
      <div className="space-y-px">
          {group.tasks.map((task) => (
            <TaskItem
              active={taskId === task.id}
              key={task.id}
              select={select}
              task={task}
            />
          ))}
      </div>
    </details>
  );
});

StatusGroup.displayName = 'StatusGroup';

export default StatusGroup;
