// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';

import { CatalogFrame } from '../Marketplace/CatalogLayout';
import { BackLink, MarketFacts } from '../Marketplace/MarketDetail';
import styles from './apps.module.css';
import AppTile from './AppTile';
import { CardSection } from './MarketCard';

interface AppDetailProps {
  /** "+ Connect" while it is not connected, or what it opens once it is. */
  action?: ReactNode;
  backHref: string;
  children: ReactNode;
  connected: boolean;
  facts: [label: string, value: ReactNode][];
  headingRef?: Ref<HTMLHeadingElement>;
  icon: LucideIcon;
  name: string;
  readme: string;
  summary: string;
}

/**
 * An app's own page: a back link, then the header — its tile, name, a Connected
 * pill once connected, what it does, and its action. Below it, its accounts and
 * permissions in cards, then what the app is and who makes it.
 */
const AppDetail = ({
  action,
  backHref,
  children,
  connected,
  facts,
  headingRef,
  icon,
  name,
  readme,
  summary,
}: AppDetailProps) => (
  <CatalogFrame>
    <article aria-label={name} className={styles.detail}>
      <BackLink href={backHref}>Back</BackLink>
      <header className={styles.detailHeader}>
        <AppTile icon={icon} size={56} />
        <div className={styles.detailText}>
          <div className={styles.detailName}>
            <h2 ref={headingRef} tabIndex={-1}>
              {name}
            </h2>
            {connected && <span className={styles.status}>Connected</span>}
          </div>
          <p className={styles.summary}>{summary}</p>
        </div>
        {action}
      </header>
      {children}
      <CardSection title="Information">
        <p>{readme}</p>
        <MarketFacts facts={facts} />
      </CardSection>
    </article>
  </CatalogFrame>
);

export default AppDetail;
