// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { FileCheck2 } from 'lucide-react';
import { memo } from 'react';

import SuggestionChips, { type SuggestionChipsProps } from './SuggestionChips';

const AgentBuilderWelcome = memo<SuggestionChipsProps>(
  ({ disabled, onChoose }) => {
    return (
      <div className="flex w-full min-w-0 flex-col gap-3">
        <FileCheck2 size={28} className="text-[var(--workspace-accent)]" aria-hidden />
        <h3 className="!mb-0">Start with a notice rule</h3>
        <p className="text-muted-foreground">
          Choose an example to edit, then select Review setup to compare it with your current settings.
        </p>
        <SuggestionChips count={3} disabled={disabled} onChoose={onChoose} />
      </div>
    );
  },
);

AgentBuilderWelcome.displayName = 'AgentBuilderWelcome';

export default AgentBuilderWelcome;
