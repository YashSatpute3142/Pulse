import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

// The page that was open when the document loaded. Focus is NOT moved there: a programmatic focus on the h1 would
// become the starting point for Tab, so "Skip to main content" (first in the DOM) would become the LAST tab stop.
const boot = { path: null, left: false };

/** Test helper: pretend the document has just loaded. */
export function resetPageFocusForTests() { boot.path = null; boot.left = false; }

/**
 * In-app navigation: move focus to the page h1 (DESIGN_SYSTEM 11). On the first page after a full load focus stays
 * at the top of the document so the skip link is the first Tab stop. Attach the returned ref to the h1 (tabIndex -1).
 */
export function usePageFocus() {
  const ref = useRef(null);
  const { pathname } = useLocation();
  useEffect(() => {
    if (boot.path === null) boot.path = pathname;
    if (!boot.left && pathname === boot.path) return;
    boot.left = true;
    ref.current?.focus({ preventScroll: true });
  }, [pathname]);
  return ref;
}
