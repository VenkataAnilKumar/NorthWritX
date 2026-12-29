// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
import { BaseEdge, type Edge, type EdgeProps, getSmoothStepPath } from '@xyflow/react'

export type WorkflowEdgeType = Edge<
  { isConnectedToSelection: boolean; isOnRunPath: boolean },
  'workflowEdge'
>

/** A line between two steps. The last test's path wins over the selected step. */
export function WorkflowEdgeView({
  data,
  sourcePosition,
  sourceX,
  sourceY,
  targetPosition,
  targetX,
  targetY,
}: EdgeProps<WorkflowEdgeType>) {
  const [edgePath] = getSmoothStepPath({
    borderRadius: 8,
    offset: 16,
    sourcePosition,
    sourceX,
    sourceY,
    targetPosition,
    targetX,
    targetY,
  })
  const color = data?.isOnRunPath
    ? 'var(--workspace-accent)'
    : data?.isConnectedToSelection
      ? 'var(--workspace-secondary)'
      : 'var(--canvas-line)'

  return (
    <BaseEdge path={edgePath} style={{ stroke: color, strokeWidth: data?.isOnRunPath ? 2.5 : 1.5 }} />
  )
}
