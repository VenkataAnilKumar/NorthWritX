// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
import { type LucideIcon, Maximize, ZoomIn, ZoomOut } from 'lucide-react'
import styles from './canvas.module.css'

interface CanvasToolbarButtonProps {
  icon: LucideIcon
  label: string
  onClick: () => void
}

function CanvasToolbarButton({ icon: Icon, label, onClick }: CanvasToolbarButtonProps) {
  return (
    <button aria-label={label} title={label} type='button' onClick={onClick}>
      <Icon aria-hidden size={16} />
    </button>
  )
}

interface CanvasToolbarProps {
  onFit: () => void
  onZoomIn: () => void
  onZoomOut: () => void
}

export function CanvasToolbar({ onFit, onZoomIn, onZoomOut }: CanvasToolbarProps) {
  return (
    <div aria-label='Canvas controls' className={styles.toolbar} role='group'>
      <CanvasToolbarButton icon={ZoomOut} label='Zoom out' onClick={onZoomOut} />
      <CanvasToolbarButton icon={ZoomIn} label='Zoom in' onClick={onZoomIn} />
      <CanvasToolbarButton icon={Maximize} label='Fit to view' onClick={onFit} />
    </div>
  )
}
