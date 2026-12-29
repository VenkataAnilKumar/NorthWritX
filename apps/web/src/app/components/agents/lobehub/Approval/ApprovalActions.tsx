// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { useId, useState } from 'react';

import styles from './approval.module.css';

type Choice = 'approve' | 'reject';

interface ApprovalActionsProps {
  approveLabel: string;
  loading: boolean;
  onSubmit: (choice: Choice) => void;
  rejectLabel: string;
}

/**
 * The numbered choices and Submit. Nothing is chosen at first, and there are no
 * page-wide shortcuts, because approving sends a file outside NorthWrit.
 */
const ApprovalActions = ({ approveLabel, loading, onSubmit, rejectLabel }: ApprovalActionsProps) => {
  const [choice, setChoice] = useState<Choice>();
  const group = useId();

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (choice && !loading) onSubmit(choice);
      }}
    >
      <div aria-label="Your decision" className={styles.optionList} role="radiogroup">
        {(['approve', 'reject'] as const).map((value, index) => (
          <label className={styles.option} data-selected={choice === value} key={value}>
            <input
              checked={choice === value}
              className="sr-only"
              disabled={loading}
              name={group}
              type="radio"
              onChange={() => setChoice(value)}
            />
            <span aria-hidden className={styles.number}>
              {index + 1}.
            </span>
            <span>{value === 'approve' ? approveLabel : rejectLabel}</span>
          </label>
        ))}
      </div>
      <div className={styles.footer}>
        <button className="agent-action" disabled={!choice || loading} type="submit">
          Submit
        </button>
      </div>
    </form>
  );
};

export default ApprovalActions;
