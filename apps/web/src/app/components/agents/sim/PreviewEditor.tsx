// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
import { type LucideIcon, X } from 'lucide-react'
import { type ReactNode, type Ref, useId } from 'react'
import styles from './canvas.module.css'

interface PreviewEditorProps {
  children: ReactNode
  headingRef?: Ref<HTMLHeadingElement>
  icon: LucideIcon
  name: string
  onClose: () => void
}

/** The panel beside the canvas with the selected block's settings. */
export function PreviewEditor({ children, headingRef, icon: Icon, name, onClose }: PreviewEditorProps) {
  const id = useId()

  return (
    <section aria-labelledby={id} className={styles.editor}>
      <header className={styles.editorHeader}>
        <span aria-hidden className={styles.editorTile}>
          <Icon size={16} />
        </span>
        <h3 className={styles.editorTitle} id={id} ref={headingRef} tabIndex={-1}>
          {name}
        </h3>
        <button aria-label='Close step' type='button' onClick={onClose}>
          <X aria-hidden size={16} />
        </button>
      </header>
      <div className={styles.editorBody}>{children}</div>
    </section>
  )
}
