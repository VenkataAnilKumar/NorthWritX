// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { BotIcon, GraduationCapIcon, LayoutGridIcon, Link2Icon, PackageCheckIcon } from 'lucide-react';

import NavItem from '../NavPanel/NavItem';
import styles from '../NavPanel/navPanel.module.css';
import SideBarLayout from '../NavPanel/SideBarLayout';
import { type CatalogKind, catalogPath } from './paths';

// List a section only once its workflow is delivered.
const items = [
  { icon: BotIcon, key: 'agents' },
  { icon: GraduationCapIcon, key: 'skills' },
  { icon: LayoutGridIcon, key: 'apps' },
  { icon: Link2Icon, key: 'connected' },
  { icon: PackageCheckIcon, key: 'installed' },
] satisfies { icon: LucideIcon; key: CatalogKind }[];

interface MarketNavProps {
  active: CatalogKind;
  /** A section without a label is not offered. */
  labels: Partial<Record<CatalogKind, string>>;
}

const MarketNav = ({ active, labels }: MarketNavProps) => (
  <SideBarLayout
    label="LexHub sections"
    body={
      <div className={styles.group}>
        {items.filter(({ key }) => labels[key]).map(({ icon, key }) => (
          <NavItem
            active={key === active}
            href={catalogPath(key)}
            icon={icon}
            key={key}
            title={labels[key]!}
          />
        ))}
      </div>
    }
  />
);

export default MarketNav;
