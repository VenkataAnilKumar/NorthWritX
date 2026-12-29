// Copyright 2026 Sim Studio, Inc. Licensed under the Apache License, Version 2.0.
// Modified for NorthWrit. See README.md, LICENSE and NOTICE.
import { Handle, type Node, type NodeProps, Position } from '@xyflow/react'
import styles from './canvas.module.css'
import { SubBlockRowView } from './SubBlockRowView'
import { getRowCenter, type WorkflowBlock } from './workflow-data'

export type WorkflowBlockNode = Node<
  {
    block: WorkflowBlock
    disabled: boolean
    /** The last test went through this block. */
    isOnRunPath: boolean
    isSelected: boolean
    onSelect: (id: string) => void
  },
  'workflowBlock'
>

/** A workflow step as a card: name, type tag and a row for each setting. */
export function WorkflowBlockView({ data }: NodeProps<WorkflowBlockNode>) {
  const { block, disabled, isOnRunPath, isSelected, onSelect } = data
  const { Icon } = block

  const content = (
    <>
      <span className={styles.blockHeader}>
        <Icon aria-hidden className={styles.blockIcon} size={16} />
        <span className={styles.blockName}>{block.name}</span>
        {block.typeLabel && <span className={styles.typeTag}>{block.typeLabel}</span>}
      </span>
      {block.rows.map((row) => (
        <SubBlockRowView key={row.title} title={row.title} displayValue={row.value} />
      ))}
    </>
  )

  return (
    <>
      <Handle
        className={styles.handle}
        id='target'
        isConnectable={false}
        position={block.endOf ? Position.Left : Position.Top}
        type='target'
      />
      {block.endOf ? (
        <div className={styles.block} data-on-path={isOnRunPath}>
          {content}
        </div>
      ) : (
        <button
          aria-pressed={isSelected}
          className={styles.block}
          data-block-id={block.id}
          data-on-path={isOnRunPath}
          disabled={disabled}
          type='button'
          onClick={() => onSelect(block.id)}
        >
          {content}
        </button>
      )}
      {block.rows.map(
        (row, index) =>
          row.target && (
            <Handle
              className={styles.handle}
              id={`row-${index}`}
              isConnectable={false}
              key={row.title}
              position={Position.Right}
              style={{ top: getRowCenter(index) }}
              type='source'
            />
          )
      )}
      <Handle
        className={styles.handle}
        id='source'
        isConnectable={false}
        position={Position.Bottom}
        type='source'
      />
    </>
  )
}
