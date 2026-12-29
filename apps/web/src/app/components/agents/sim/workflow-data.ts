// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
import type { LucideIcon } from 'lucide-react'

/** Shared by the cards and the layout, so connection points line up with their rows. */
export const BLOCK_DIMENSIONS = {
  FIXED_WIDTH: 250,
  END_WIDTH: 120,
  HEADER_HEIGHT: 40,
  WORKFLOW_ROW_HEIGHT: 24,
  WORKFLOW_CONTENT_PADDING: 8,
  VERTICAL_GAP: 32,
  HORIZONTAL_GAP: 36,
} as const

export interface WorkflowBlockRow {
  title: string
  value: string
  /** A branch row has its own connection on the right edge. */
  target?: string
}

export interface WorkflowBlock {
  id: string
  name: string
  Icon: LucideIcon
  typeLabel?: string
  rows: WorkflowBlockRow[]
  /** An end card sits beside the block that leads to it and has no settings. */
  endOf?: string
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  /** The branch row the line leaves from. Without it the line leaves from the bottom. */
  row?: number
}

const isEnd = (block: WorkflowBlock) => block.endOf !== undefined

export const getBlockHeight = (block: WorkflowBlock) =>
  BLOCK_DIMENSIONS.HEADER_HEIGHT +
  block.rows.length * BLOCK_DIMENSIONS.WORKFLOW_ROW_HEIGHT +
  (block.rows.length ? BLOCK_DIMENSIONS.WORKFLOW_CONTENT_PADDING : 0)

export const getRowCenter = (row: number) =>
  BLOCK_DIMENSIONS.HEADER_HEIGHT + (row + 0.5) * BLOCK_DIMENSIONS.WORKFLOW_ROW_HEIGHT

/** Blocks run down one column in order. Lines and positions follow from that order. */
export function layoutWorkflow(blocks: WorkflowBlock[]) {
  const steps = blocks.filter((block) => !isEnd(block))
  const positions = new Map<string, { x: number; y: number }>()
  const edges: WorkflowEdge[] = []
  let y = 0

  steps.forEach((block, index) => {
    positions.set(block.id, { x: 0, y })
    y += getBlockHeight(block) + BLOCK_DIMENSIONS.VERTICAL_GAP
    block.rows.forEach((row, rowIndex) => {
      if (row.target) {
        edges.push({
          id: `${block.id}:${rowIndex}`,
          source: block.id,
          target: row.target,
          row: rowIndex,
        })
      }
    })
    const next = steps[index + 1]
    if (next) edges.push({ id: `${block.id}:next`, source: block.id, target: next.id })
  })

  for (const block of blocks) {
    const origin = block.endOf && positions.get(block.endOf)
    if (!origin) continue
    positions.set(block.id, {
      x: BLOCK_DIMENSIONS.FIXED_WIDTH + BLOCK_DIMENSIONS.HORIZONTAL_GAP,
      y: origin.y + BLOCK_DIMENSIONS.HEADER_HEIGHT,
    })
  }

  return {
    positions,
    edges,
    width:
      BLOCK_DIMENSIONS.FIXED_WIDTH + BLOCK_DIMENSIONS.HORIZONTAL_GAP + BLOCK_DIMENSIONS.END_WIDTH,
    height: y - BLOCK_DIMENSIONS.VERTICAL_GAP,
  }
}
