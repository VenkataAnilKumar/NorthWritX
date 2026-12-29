// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { type ReactElement, useId } from 'react';

import styles from './rows.module.css';

interface ToolListGroupProps {
  desc?: string;
  /** One element per skill, source or rule, each with its own key. */
  rows: ReactElement[];
  title: string;
}

/** One list as a settings group: a heading, what it means and one divided row per item. */
const ToolListGroup = ({ desc, rows, title }: ToolListGroupProps) => {
  const id = useId();

  return (
    <section aria-labelledby={id} className={styles.group}>
      <header className={styles.heading}>
        <h3 className="!mb-0" id={id}>
          {title}
        </h3>
        {desc && <p className="text-muted-foreground">{desc}</p>}
      </header>
      <ul>
        {rows.map((row) => (
          <li className={styles.row} key={row.key}>
            {row}
          </li>
        ))}
      </ul>
    </section>
  );
};

export default ToolListGroup;
