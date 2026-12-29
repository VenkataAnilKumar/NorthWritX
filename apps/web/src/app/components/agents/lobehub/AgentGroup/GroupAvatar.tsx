// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';

import styles from './group.module.css';

/** One icon for a member, or the first four members of a team in a grid. */
const GroupAvatar = ({ icons }: { icons: LucideIcon[] }) => (
  <span aria-hidden className={styles.avatar} data-group={icons.length > 1 || undefined}>
    {icons.slice(0, 4).map((Icon, index) => (
      <Icon key={index} size={icons.length > 1 ? 18 : 28} />
    ))}
  </span>
);

export default GroupAvatar;
