// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
'use client'

import '@xyflow/react/dist/base.css'

import {
  type EdgeTypes,
  type NodeTypes,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
} from '@xyflow/react'
import { type CSSProperties, useEffect, useMemo, useState } from 'react'
import { CanvasToolbar } from './CanvasToolbar'
import styles from './canvas.module.css'
import { WorkflowBlockView, type WorkflowBlockNode } from './WorkflowBlockView'
import { WorkflowEdgeView, type WorkflowEdgeType } from './WorkflowEdgeView'
import { BLOCK_DIMENSIONS, getBlockHeight, layoutWorkflow, type WorkflowBlock } from './workflow-data'

const NODE_TYPES = { workflowBlock: WorkflowBlockView } satisfies NodeTypes
const EDGE_TYPES = { workflowEdge: WorkflowEdgeView } satisfies EdgeTypes
const FIT_VIEW_OPTIONS = { maxZoom: 1, padding: '16px' } as const

interface WorkflowCanvasProps {
  blocks: WorkflowBlock[]
  disabled?: boolean
  label: string
  /** The lines the last test followed. */
  runPath: string[]
  selectedId?: string
  onSelect: (id: string) => void
}

/** Refits the workflow when its size or the space for it changes. */
function FitViewOnChange({ layoutKey, onFit }: { layoutKey: string; onFit: () => void }) {
  const { fitView } = useReactFlow()
  const width = useStore((state) => state.width)
  const height = useStore((state) => state.height)

  useEffect(() => {
    if (!width || !height) return
    void fitView(FIT_VIEW_OPTIONS)
    onFit()
  }, [fitView, height, layoutKey, onFit, width])

  return null
}

function Canvas({ blocks, disabled = false, label, runPath, selectedId, onSelect }: WorkflowCanvasProps) {
  const { fitView, zoomIn, zoomOut } = useReactFlow()
  // Dragging scrolls the page until the reader changes the zoom.
  const [isPannable, setIsPannable] = useState(false)
  const [resetPan] = useState(() => () => setIsPannable(false))
  const layout = useMemo(() => layoutWorkflow(blocks), [blocks])

  const { edges, nodes } = useMemo(() => {
    const pathBlocks = new Set(
      layout.edges.filter((edge) => runPath.includes(edge.id)).flatMap((edge) => [edge.source, edge.target])
    )
    return {
      nodes: blocks.map((block): WorkflowBlockNode => {
        const width = block.endOf ? BLOCK_DIMENSIONS.END_WIDTH : BLOCK_DIMENSIONS.FIXED_WIDTH
        const height = getBlockHeight(block)
        return {
          data: {
            block,
            disabled,
            isOnRunPath: pathBlocks.has(block.id),
            isSelected: block.id === selectedId,
            onSelect,
          },
          height,
          id: block.id,
          position: layout.positions.get(block.id)!,
          type: 'workflowBlock',
          width,
        }
      }),
      edges: layout.edges.map(
        (edge): WorkflowEdgeType => ({
          data: {
            isConnectedToSelection: edge.source === selectedId || edge.target === selectedId,
            isOnRunPath: runPath.includes(edge.id),
          },
          id: edge.id,
          source: edge.source,
          sourceHandle: edge.row === undefined ? 'source' : `row-${edge.row}`,
          target: edge.target,
          targetHandle: 'target',
          type: 'workflowEdge',
          zIndex: runPath.includes(edge.id) ? 1 : 0,
        })
      ),
    }
  }, [blocks, disabled, layout, onSelect, runPath, selectedId])

  return (
    <div className={styles.frame}>
      <div
        aria-label={label}
        className={styles.canvas}
        data-pannable={isPannable}
        role='group'
        style={{ '--flow-height': layout.height, '--flow-width': layout.width } as CSSProperties}
      >
        <ReactFlow
          disableKeyboardA11y
          edges={edges}
          edgesFocusable={false}
          edgeTypes={EDGE_TYPES}
          elementsSelectable={false}
          maxZoom={2}
          minZoom={0.3}
          nodes={nodes}
          nodesConnectable={false}
          nodesDraggable={false}
          nodesFocusable={false}
          nodeTypes={NODE_TYPES}
          panOnDrag={isPannable}
          preventScrolling={false}
          zoomOnDoubleClick={false}
          zoomOnScroll={false}
          onMoveEnd={(event) => event && setIsPannable(true)}
        >
          <FitViewOnChange layoutKey={`${layout.height}:${blocks.length}`} onFit={resetPan} />
        </ReactFlow>
      </div>
      <CanvasToolbar
        onFit={() => {
          void fitView(FIT_VIEW_OPTIONS)
          resetPan()
        }}
        onZoomIn={() => {
          void zoomIn()
          setIsPannable(true)
        }}
        onZoomOut={() => {
          void zoomOut()
          setIsPannable(true)
        }}
      />
    </div>
  )
}

/** A workflow drawn as connected cards. Selecting a card opens its settings. */
export function WorkflowCanvas(props: WorkflowCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}
