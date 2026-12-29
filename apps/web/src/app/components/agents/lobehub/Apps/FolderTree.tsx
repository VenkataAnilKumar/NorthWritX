// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { FolderIcon, FolderOpenIcon, FolderPlusIcon } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';

import styles from './apps.module.css';

export interface FolderTreeItem {
  /** Why it can't be chosen. */
  blocked?: string;
  details?: ReactNode;
  id: string;
  name: string;
}

interface FolderTreeProps {
  disabled?: boolean;
  items: FolderTreeItem[];
  label: string;
  onFolderClick: (id: string) => void;
  selectedKey?: string;
}

/** Folders to choose one from. Google Drive lists them flat, so there is nothing to expand. */
const FolderTree = ({ disabled, items, label, onFolderClick, selectedKey }: FolderTreeProps) => {
  const group = useId();

  return (
    <div aria-label={label} className={styles.tree} role="radiogroup">
      {items.map(({ blocked, details, id, name }) => {
        const active = id === selectedKey;
        const Icon = active ? FolderOpenIcon : FolderIcon;
        return (
          <label className={styles.folder} data-active={active} data-blocked={!!blocked} key={id}>
            <input
              checked={active}
              className="sr-only"
              disabled={disabled || !!blocked}
              name={group}
              type="radio"
              onChange={() => onFolderClick(id)}
            />
            <Icon aria-hidden size={16} />
            <span className={styles.text}>
              <span>{name}</span>{' '}
              {(blocked || details) && <span className={styles.summary}>{blocked ?? details}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
};

interface NewFolderInputProps {
  onCancel: () => void;
  onNamed: (name: string) => void;
}

/** Inline row that names a folder. It is created only once the filing is approved. */
export const NewFolderInput = ({ onCancel, onNamed }: NewFolderInputProps) => {
  const [name, setName] = useState('');
  const submit = () => name.trim() && onNamed(name.trim());

  return (
    <div className={styles.newFolder}>
      <span className={styles.newFolderField}>
        <FolderPlusIcon aria-hidden size={16} />
        <input
          autoFocus
          aria-label="New folder name"
          maxLength={100}
          placeholder="New folder name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onCancel();
            }
          }}
        />
      </span>
      <button className="agent-chip" type="button" onClick={onCancel}>
        Cancel
      </button>
      <button className="agent-chip" disabled={!name.trim()} type="button" onClick={submit}>
        Use this name
      </button>
    </div>
  );
};

export default FolderTree;
