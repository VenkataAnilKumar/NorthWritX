// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { type ReactNode, useId } from 'react';

import styles from './market.module.css';

interface MarketSectionProps {
  children: ReactNode;
  count?: number;
  title: string;
}

/** A titled block of listings or facts, with a count when it holds listings. */
const MarketSection = ({ children, count, title }: MarketSectionProps) => {
  const id = useId();

  return (
    <section aria-labelledby={id} className={styles.section}>
      <div className={styles.sectionHeader}>
        <h3 id={id}>{title}</h3>
        {count !== undefined && <span className="text-muted-foreground">{count}</span>}
      </div>
      {children}
    </section>
  );
};

export default MarketSection;
