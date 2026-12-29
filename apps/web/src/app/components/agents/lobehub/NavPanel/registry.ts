// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { type ReactNode, useSyncExternalStore } from 'react';

export type NavPanelOwner = symbol;

export interface NavPanelEntry {
  node: ReactNode;
  owner: NavPanelOwner;
  title: string;
}

let snapshot: NavPanelEntry | null = null;
const listeners = new Set<() => void>();

const publish = (next: NavPanelEntry | null) => {
  snapshot = next;
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const registerNavPanelContent = (entry: NavPanelEntry) => {
  if (
    snapshot?.owner === entry.owner &&
    snapshot.node === entry.node &&
    snapshot.title === entry.title
  )
    return;

  publish(entry);
};

export const unregisterNavPanelContent = (owner: NavPanelOwner) => {
  if (snapshot?.owner === owner) publish(null);
};

/** The menu the current page has placed in the sidebar, if any. */
export const useNavPanelContent = () =>
  useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => null,
  );
