// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { ReactNode } from 'react';

import styles from './market.module.css';

export const CatalogFrame = ({ children }: { children: ReactNode }) => (
  <div className={styles.frame}>{children}</div>
);

export const CardGrid = ({ children }: { children: ReactNode }) => (
  <div className={styles.cards}>{children}</div>
);

export const RowList = ({ children }: { children: ReactNode }) => (
  <ul className={styles.rows}>{children}</ul>
);
