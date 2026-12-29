// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { ReactNode } from 'react';

import rows from '../ProfileEditor/rows.module.css';
import styles from './versions.module.css';

export interface TimelineVersion {
  /** What can be done with this version, below its note. */
  children?: ReactNode;
  createdAt?: string;
  current: boolean;
  id: string;
  note: string;
  status?: string;
  title: string;
  version: number;
}

/** Saved versions, newest first: when on the left, which version and its settings on the right. */
const VersionTimeline = ({ versions }: { versions: TimelineVersion[] }) => (
  <ol aria-label="Versions" className={styles.list}>
    {versions.map(({ children, createdAt, current, id, note, status, title, version }) => (
      <li className={styles.version} key={id}>
        {createdAt ? (
          <time className={styles.time} dateTime={createdAt}>
            {new Date(createdAt).toLocaleString()}
          </time>
        ) : (
          <span className={styles.time} />
        )}
        <span aria-hidden className={styles.axis}>
          <span className={styles.dot} data-current={current} />
        </span>
        <div className={styles.body}>
          <div className={styles.tags}>
            <h3 className="font-medium">Version {version}</h3>
            {current && <span className={rows.tag}>Latest</span>}
            {status && <span className={rows.tag}>{status}</span>}
          </div>
          <p>{title}</p>
          <p className="text-muted-foreground">{note}</p>
          {children}
        </div>
      </li>
    ))}
  </ol>
);

export default VersionTimeline;
