// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { UserRoundIcon } from 'lucide-react';
import Link from 'next/link';

import styles from './apps.module.css';
import { CardSection } from './MarketCard';

interface ConnectorAccountsProps {
  /** My own account, or none. Other people's accounts are never listed. */
  account?: { details: string; error?: string; name: string };
  empty: string;
  /** Where an account is connected, re-authorized and removed. */
  manageHref?: string;
}

/** The account connected to one app. A broken account's next step is on the row. */
const ConnectorAccounts = ({ account, empty, manageHref }: ConnectorAccountsProps) => (
  <CardSection
    title="Accounts"
    extra={
      manageHref && (
        <Link className="agent-chip" href={manageHref}>
          {account ? 'Manage in Settings' : 'Connect in Settings'}
        </Link>
      )
    }
  >
    {account ? (
      <div className={styles.account}>
        <span aria-hidden className={styles.glyph}>
          <UserRoundIcon size={16} />
        </span>
        <div className={styles.text}>
          <span className={styles.accountName}>{account.name}</span>
          <span className={styles.summary}>
            {account.error && <span className={styles.errorTag}>{account.error}</span>}
            {account.details}
          </span>
        </div>
        {account.error && manageHref && (
          <Link className="agent-chip" href={manageHref}>
            Re-authorize
          </Link>
        )}
      </div>
    ) : (
      <p className={styles.empty}>{empty}</p>
    )}
  </CardSection>
);

export default ConnectorAccounts;
