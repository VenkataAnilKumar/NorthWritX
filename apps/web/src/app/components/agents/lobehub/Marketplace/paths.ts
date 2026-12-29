// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
export type CatalogKind = 'agents' | 'apps' | 'connected' | 'installed' | 'skills';

/** A section of the catalog, or one listing's page inside it. */
export const catalogPath = (kind: CatalogKind, item?: string) => {
  const search = new URLSearchParams({ view: kind });
  if (item) search.set('item', item);
  return `/lexhub?${search}`;
};
