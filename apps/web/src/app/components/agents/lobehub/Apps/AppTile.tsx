// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';

import styles from './apps.module.css';

/** The app's logo on a Surface tile, like an app icon: catalog rows use 40, the detail header 56. */
const AppTile = ({ icon: Icon, size }: { icon: LucideIcon; size: number }) => (
  <span
    aria-hidden
    className={styles.tile}
    style={{ borderRadius: Math.round(size * 0.25), height: size, width: size }}
  >
    <Icon size={Math.round(size * 0.5)} />
  </span>
);

export default AppTile;
