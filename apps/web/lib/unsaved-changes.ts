'use client';

import { useEffect } from 'react';

/**
 * One page at a time holds unsaved edits (the PFMEA grid or the 8D editor).
 * The guard asks before the browser unloads the page and before any in-app
 * navigation: a same-origin link click, or a programmatic route change that
 * calls confirmLeave() first (the command palette).
 */
let unsaved = false;

export const LEAVE_MESSAGE = 'You have unsaved changes. Leave and lose them?';

/** True when navigation may go ahead: nothing unsaved, or the user agreed to lose it. */
export function confirmLeave(): boolean {
  return !unsaved || window.confirm(LEAVE_MESSAGE);
}

function isInAppLink(event: MouseEvent): HTMLAnchorElement | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return null;
  const anchor = (event.target as Element | null)?.closest?.('a[href]');
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target && anchor.target !== '_self') return null;
  if (anchor.hasAttribute('download')) return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  // A link to the same page (an anchor or the current URL) does not leave it.
  if (
    url.pathname === window.location.pathname &&
    url.search === window.location.search
  )
    return null;
  return anchor;
}

export function useUnsavedChangesGuard(dirty: boolean): void {
  useEffect(() => {
    unsaved = dirty;
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      if (!isInAppLink(e)) return;
      if (!window.confirm(LEAVE_MESSAGE)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    // Capture phase, so the check runs before Next's Link handler navigates.
    document.addEventListener('click', onClick, true);
    return () => {
      unsaved = false;
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}
