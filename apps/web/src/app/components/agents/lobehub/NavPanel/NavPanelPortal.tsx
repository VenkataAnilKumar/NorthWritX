// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import { memo, type PropsWithChildren, useLayoutEffect, useState } from 'react';

import { registerNavPanelContent, unregisterNavPanelContent } from './registry';

interface NavPanelPortalProps extends PropsWithChildren {
  /** Shown next to the back button at the top of the sidebar. */
  title: string;
}

/** Shows a page's own menu in the sidebar while that page is mounted. */
const NavPanelPortal = memo<NavPanelPortalProps>(({ children, title }) => {
  const [owner] = useState(() => Symbol('NavPanelPortal'));

  useLayoutEffect(() => {
    registerNavPanelContent({ node: children, owner, title });
  }, [children, owner, title]);

  useLayoutEffect(() => () => unregisterNavPanelContent(owner), [owner]);

  return null;
});

NavPanelPortal.displayName = 'NavPanelPortal';

export default NavPanelPortal;
