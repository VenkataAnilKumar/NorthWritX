// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { BanIcon, HandIcon } from 'lucide-react';

import styles from './apps.module.css';

export type ToolPermission = 'disabled' | 'needs_approval';

const choices = [
  { icon: HandIcon, label: 'Needs approval', permission: 'needs_approval' },
  { icon: BanIcon, label: 'Off', permission: 'disabled' },
] as const;

interface ToolPermissionRowProps {
  description: string;
  /** Read-only mode — the caller lacks the manage permission for this connector. */
  disabled?: boolean;
  onPermissionChange: (permission: ToolPermission) => void;
  permission: ToolPermission;
  toolName: string;
}

/** One tool and its permission. NorthWrit has no "auto": every send needs approval. */
const ToolPermissionRow = ({
  description,
  disabled,
  onPermissionChange,
  permission,
  toolName,
}: ToolPermissionRowProps) => (
  <div className={styles.permissionRow}>
    <div className={styles.text}>
      <span className={styles.toolName}>{toolName}</span>
      <span className={styles.summary}>{description}</span>
    </div>
    <div aria-label={`Permission for ${toolName}`} className={styles.permissions} role="group">
      {choices.map(({ icon: Icon, label, permission: value }) => (
        <button
          aria-pressed={permission === value}
          className={styles.permission}
          disabled={disabled}
          key={value}
          type="button"
          onClick={() => permission !== value && onPermissionChange(value)}
        >
          <Icon aria-hidden size={14} />
          {label}
        </button>
      ))}
    </div>
  </div>
);

export default ToolPermissionRow;
