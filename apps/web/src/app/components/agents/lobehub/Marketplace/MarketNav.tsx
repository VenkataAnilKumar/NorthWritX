// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { BotIcon, GraduationCapIcon, PackageCheckIcon } from 'lucide-react';

import NavItem from '../NavPanel/NavItem';
import styles from '../NavPanel/navPanel.module.css';
import SideBarLayout from '../NavPanel/SideBarLayout';
import { type CatalogKind, catalogPath } from './paths';

// List a section only once its workflow is delivered.
const items = [
  { icon: BotIcon, key: 'agents' },
  { icon: GraduationCapIcon, key: 'skills' },
  { icon: PackageCheckIcon, key: 'installed' },
] satisfies { icon: LucideIcon; key: CatalogKind }[];

interface MarketNavProps {
  active: CatalogKind;
  labels: Record<CatalogKind, string>;
}

const MarketNav = ({ active, labels }: MarketNavProps) => (
  <SideBarLayout
    label="LexHub sections"
    body={
      <div className={styles.group}>
        {items.map(({ icon, key }) => (
          <NavItem
            active={key === active}
            href={catalogPath(key)}
            icon={icon}
            key={key}
            title={labels[key]}
          />
        ))}
      </div>
    }
  />
);

export default MarketNav;
