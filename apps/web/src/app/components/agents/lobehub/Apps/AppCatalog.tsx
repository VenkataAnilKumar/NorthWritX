// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { PlusIcon, Settings2Icon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode, Ref } from 'react';

import CatalogHeader from '../Marketplace/CatalogHeader';
import { CatalogFrame } from '../Marketplace/CatalogLayout';
import MarketSection from '../Marketplace/MarketSection';
import AppRow from './AppRow';
import styles from './apps.module.css';

export interface CatalogApp {
  category: string;
  connected: boolean;
  href: string;
  icon: LucideIcon;
  id: string;
  name: string;
  summary: string;
}

interface AppCatalogProps {
  /** Undefined while they load. */
  apps?: CatalogApp[];
  children?: ReactNode;
  /** Show only the apps I have connected. */
  connected?: boolean;
  description: string;
  empty: ReactNode;
  error?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  manageHref: string;
  title: string;
}

/**
 * The Apps catalog: apps grouped by category in two columns. A row opens the
 * app's page, and so does its `+`. A connected row links to where the
 * connection is managed.
 */
const AppCatalog = ({
  apps,
  children,
  connected,
  description,
  empty,
  error,
  headingRef,
  manageHref,
  title,
}: AppCatalogProps) => {
  const rows = apps?.filter((app) => !connected || app.connected);
  const categories = [...new Set(rows?.map((app) => app.category))];

  return (
    <CatalogFrame>
      <CatalogHeader description={description} headingRef={headingRef} title={title} />
      {error}
      {!rows
        ? !error && <p role="status">Loading apps…</p>
        : !rows.length && (
            <p className={styles.empty} role="status">
              {empty}
            </p>
          )}
      {categories.map((category) => {
        const items = rows!.filter((app) => app.category === category);
        return (
          <MarketSection count={items.length} key={category} title={category}>
            <ul className={styles.grid}>
              {items.map((app) => (
                <AppRow
                  href={app.href}
                  icon={app.icon}
                  key={app.id}
                  name={app.name}
                  summary={app.summary}
                  action={
                    app.connected ? (
                      <Link
                        aria-label={`Manage ${app.name}`}
                        className={styles.iconButton}
                        href={manageHref}
                        title="Manage in Settings"
                      >
                        <Settings2Icon aria-hidden size={16} />
                      </Link>
                    ) : (
                      <Link
                        aria-label={`Connect ${app.name}`}
                        className={styles.iconButton}
                        href={app.href}
                        title="Connect"
                      >
                        <PlusIcon aria-hidden size={18} />
                      </Link>
                    )
                  }
                />
              ))}
            </ul>
          </MarketSection>
        );
      })}
      {children}
    </CatalogFrame>
  );
};

export default AppCatalog;
