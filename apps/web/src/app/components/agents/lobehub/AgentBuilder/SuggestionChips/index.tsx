// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { memo, useCallback } from 'react';
import { noticeTaskExample } from '@/app/lib/noticeProposal';

// The approved sentence grammar is local. No provider or conversation store.
const suggestions = [
  { title: 'Flag supplier exceptions', prompt: noticeTaskExample },
  { title: 'Draft wording for any excess', prompt: 'At least one day above the playbook limit. Suggest wording.' },
  { title: 'Compare every amendment', prompt: 'Always prepare a report. Include the change from the original. Show findings only.' },
];

export interface SuggestionChipsProps {
  count?: number;
  disabled?: boolean;
  onChoose: (prompt: string) => void;
}

interface ChipItemProps {
  disabled?: boolean;
  onChoose: SuggestionChipsProps['onChoose'];
  prompt: string;
  title: string;
}

const ChipItem = memo<ChipItemProps>(({ title, prompt, disabled, onChoose }) => {
  const handleClick = useCallback(() => {
    if (disabled) return;
    onChoose(prompt);
  }, [disabled, prompt, onChoose]);

  return (
    <button
      type="button"
      disabled={disabled}
      className="w-full border border-border text-left hover:bg-app-surface-hover"
      style={{
        borderRadius: 12,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.65 : undefined,
      }}
      onClick={handleClick}
    >
      <span className="flex flex-col gap-1 px-3.5 py-3">
        <span className="text-sm font-medium">
          {title}
        </span>
        <span className="text-xs text-muted-foreground">
          {prompt}
        </span>
      </span>
    </button>
  );
});

ChipItem.displayName = 'ChipItem';

const SuggestionChips = memo<SuggestionChipsProps>(
  ({ count = 3, disabled, onChoose }) => (
    <div className="flex flex-col gap-2">
      {suggestions.slice(0, count).map((item) => (
        <ChipItem
          disabled={disabled}
          key={item.title}
          prompt={item.prompt}
          title={item.title}
          onChoose={onChoose}
        />
      ))}
    </div>
  ),
);

SuggestionChips.displayName = 'SuggestionChips';

export default SuggestionChips;
