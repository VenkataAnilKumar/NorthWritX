// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { CalendarClockIcon, CirclePauseIcon, TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import styles from './schedule.module.css';

/** What the schedule is doing, which decides the row's icon. */
export type ScheduleHealth = 'paused' | 'scheduled' | 'stopped';

const HEALTH_VISUALS = {
  paused: CirclePauseIcon,
  scheduled: CalendarClockIcon,
  stopped: TriangleAlertIcon,
};

interface ScheduledTaskRowProps {
  actions: ReactNode;
  cadence: string;
  children?: ReactNode;
  health: ScheduleHealth;
  /** When it runs next, or why it will not. */
  state: ReactNode;
  title: string;
}

/** One schedule: what it runs, how often, when it runs next or why it won't, and how its last runs went. */
const ScheduledTaskRow = ({
  actions,
  cadence,
  children,
  health,
  state,
  title,
}: ScheduledTaskRowProps) => {
  const Icon = HEALTH_VISUALS[health];
  return (
    <li aria-label={title} className={styles.row}>
      <div className={styles.head}>
        <Icon aria-hidden className={styles.icon} data-health={health} size={18} />
        <div className={styles.text}>
          <p className="font-medium">{title}</p>
          <p className="text-muted-foreground">{cadence}</p>
          <p>{state}</p>
        </div>
        <div className={styles.actions}>{actions}</div>
      </div>
      {children}
    </li>
  );
};

export default ScheduledTaskRow;
