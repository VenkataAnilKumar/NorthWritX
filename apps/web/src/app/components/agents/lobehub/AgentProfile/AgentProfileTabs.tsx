// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { useRouter } from 'next/navigation';

import {
  AGENT_PROFILE_TABS,
  type AgentProfileTab,
  buildAgentProfileTabPath,
} from './tabOptions';

/** Page switcher for phones, where the sidebar is closed. Wider screens use the sidebar. */
const AgentProfileTabs = ({ active }: { active: AgentProfileTab }) => {
  const router = useRouter();

  return (
    <select
      aria-label="Builder page"
      className="rounded-lg border border-border bg-transparent px-2 md:hidden"
      value={active}
      onChange={(event) => router.push(buildAgentProfileTabPath(event.target.value as AgentProfileTab))}
    >
      {AGENT_PROFILE_TABS.map(({ label, value }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
};

export default AgentProfileTabs;
