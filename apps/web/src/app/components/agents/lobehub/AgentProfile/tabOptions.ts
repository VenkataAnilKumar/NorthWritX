// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { LucideIcon } from 'lucide-react';
import { BookOpenIcon, FileTextIcon, FlaskConicalIcon, ShieldCheckIcon, SparklesIcon, WorkflowIcon, WrenchIcon, HistoryIcon } from 'lucide-react';

export type AgentProfileTab = 'visual' | 'instructions' | 'knowledge' | 'skills' | 'tools' | 'guardrails' | 'test' | 'versions';

interface AgentProfileTabOption {
  description: string;
  icon: LucideIcon;
  label: string;
  value: AgentProfileTab;
}

// List a page only once its settings can be saved or tested.
export const AGENT_PROFILE_TABS: AgentProfileTabOption[] = [
  {
    description: 'See how a review runs. Select a step to open its settings.',
    icon: WorkflowIcon,
    label: 'Visual Builder',
    value: 'visual',
  },
  {
    description: 'Name this preset and leave notes for the person who reviews its reports.',
    icon: FileTextIcon,
    label: 'Instructions',
    value: 'instructions',
  },
  {
    description: 'The evidence every review needs. You choose the exact versions in the Matter.',
    icon: BookOpenIcon,
    label: 'Knowledge',
    value: 'knowledge',
  },
  {
    description: 'Who checks the evidence, prepares the report and reviews it.',
    icon: SparklesIcon,
    label: 'Skills',
    value: 'skills',
  },
  {
    description: 'What each specialist can do in a review, and the steps you can leave out.',
    icon: WrenchIcon,
    label: 'Tools',
    value: 'tools',
  },
  {
    description: 'When a report is prepared, how often it can retry and what always needs you.',
    icon: ShieldCheckIcon,
    label: 'Guardrails',
    value: 'guardrails',
  },
  {
    description: 'Test a synthetic example, then save a private version to use in a Matter.',
    icon: FlaskConicalIcon,
    label: 'Test & Save',
    value: 'test',
  },
  {
    description: 'Pause, retire or restore the versions you saved. Each Matter copy keeps its own version.',
    icon: HistoryIcon,
    label: 'Versions',
    value: 'versions',
  },
];

export const buildAgentProfileTabPath = (tab: AgentProfileTab) =>
  `/agents?view=builder&section=${tab}`;

export const resolveAgentProfileTab = (value: string | null): AgentProfileTab =>
  AGENT_PROFILE_TABS.find((tab) => tab.value === value)?.value ?? 'instructions';
