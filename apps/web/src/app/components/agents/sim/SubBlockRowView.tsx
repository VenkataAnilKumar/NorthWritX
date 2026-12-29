// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
import styles from './canvas.module.css'

interface SubBlockRowViewProps {
  /** Setting label on the left. */
  title: string
  /** Current value on the right. */
  displayValue: string
}

/** One setting on a card. The fixed row height keeps branch connections beside their rows. */
export function SubBlockRowView({ title, displayValue }: SubBlockRowViewProps) {
  return (
    <span className={styles.row}>
      <span className={styles.rowTitle}>{title}</span>
      <span className={styles.rowValue}>{displayValue}</span>
    </span>
  )
}
