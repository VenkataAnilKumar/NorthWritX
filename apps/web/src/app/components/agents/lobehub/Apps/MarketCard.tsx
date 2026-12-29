// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { type ReactNode, useId } from 'react';

import styles from './apps.module.css';

interface CardSectionProps {
  children: ReactNode;
  extra?: ReactNode;
  title: string;
}

/** A titled card: the label above, the content in the Surface. */
export const CardSection = ({ children, extra, title }: CardSectionProps) => {
  const id = useId();

  return (
    <section aria-labelledby={id} className={styles.cardSection}>
      <div className={styles.cardTitle}>
        <h3 id={id}>{title}</h3>
        {extra}
      </div>
      <div className={styles.card}>{children}</div>
    </section>
  );
};
