// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';

import styles from './rows.module.css';

interface ItemRowProps {
  description: string;
  /** Shown on a small tile so every row lines up whatever the icon looks like. */
  icon: LucideIcon;
  /** What kind of thing this is, as a quiet label at the end. */
  tag?: string;
  title: string;
}

/** One skill, source or rule as a row: an icon tile, the name with a line about it and a tag. */
const ItemRow = ({ description, icon: Icon, tag, title }: ItemRowProps) => (
  <div className={styles.item}>
    <span aria-hidden className={styles.tile}>
      <Icon size={18} />
    </span>
    <div className={styles.text}>
      <p className="font-medium">{title}</p>
      <p className="text-muted-foreground">{description}</p>
    </div>
    {tag && <span className={styles.tag}>{tag}</span>}
  </div>
);

export default ItemRow;
