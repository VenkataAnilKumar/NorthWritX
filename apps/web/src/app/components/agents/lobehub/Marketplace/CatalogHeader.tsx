// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { ReactNode, Ref } from 'react';

import styles from './market.module.css';

interface CatalogHeaderProps {
  /** The search, for a catalog long enough to need one. */
  children?: ReactNode;
  description: string;
  headingRef?: Ref<HTMLHeadingElement>;
  title: string;
}

/** The name of a section, what it holds and its search. */
const CatalogHeader = ({ children, description, headingRef, title }: CatalogHeaderProps) => (
  <header className={styles.catalogHeader}>
    <div>
      <h2 className={styles.heading} ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <p className="text-muted-foreground">{description}</p>
    </div>
    {children}
  </header>
);

export default CatalogHeader;
