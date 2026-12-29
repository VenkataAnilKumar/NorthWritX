/* Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
 * Modified for NorthWrit. See ../README.md and ../LICENSE. */
import { memo } from 'react';
import { coverPattern } from './coverColor';

// Every texture is drawn in the container color at low alpha: dots in
// --cover-ink, strokes in the lighter --cover-line, and dense strokes in
// --cover-faint, so none outshouts another.
const patterns = {
  crosshatch: {
    backgroundImage:
      'repeating-linear-gradient(45deg, var(--cover-line) 0 1px, transparent 1px 10px), repeating-linear-gradient(-45deg, var(--cover-line) 0 1px, transparent 1px 10px)',
  },
  dots: {
    backgroundImage: 'radial-gradient(var(--cover-ink) 1px, transparent 1.5px)',
    backgroundSize: '10px 10px',
  },
  grid: {
    backgroundImage:
      'linear-gradient(var(--cover-faint) 1px, transparent 1px), linear-gradient(90deg, var(--cover-faint) 1px, transparent 1px)',
    backgroundSize: '16px 16px',
  },
  lines: {
    backgroundImage:
      'repeating-linear-gradient(0deg, var(--cover-faint) 0 1px, transparent 1px 8px)',
  },
  // Concentric arcs from the top-right corner, away from the avatar.
  rings: {
    backgroundImage:
      'repeating-radial-gradient(circle at 100% 0, var(--cover-line) 0 1px, transparent 1px 10px)',
  },
  scales: {
    backgroundImage:
      'radial-gradient(circle at 50% 0, transparent 6px, var(--cover-line) 6px 7px, transparent 7px)',
    backgroundSize: '14px 8px',
  },
  stagger: {
    backgroundImage:
      'radial-gradient(var(--cover-ink) 1.5px, transparent 2px), radial-gradient(var(--cover-ink) 1.5px, transparent 2px)',
    backgroundPosition: '0 0, 8px 8px',
    backgroundSize: '16px 16px',
  },
  stripes: {
    backgroundImage:
      'repeating-linear-gradient(45deg, var(--cover-line) 0 1px, transparent 1px 8px)',
  },
} as const;


interface AgentCoverProps {
  agentId: string;
  color: string;
  height: number;
}

const AgentCover = memo<AgentCoverProps>(({ agentId, color, height }) => (
  <div aria-hidden style={{
    ...patterns[coverPattern({ id: agentId })],
    height,
    backgroundColor: `color-mix(in srgb, ${color} 72%, var(--app-surface))`,
  }} />
));

AgentCover.displayName = 'AgentCover';

export default AgentCover;
