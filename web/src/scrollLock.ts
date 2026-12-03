import { useEffect } from 'react';

// Stops the page behind a pop-up (dialog, sheet, menu) from scrolling. iOS Safari ignores overflow:hidden on the
// body, so the body is pinned in place at its scroll position and put back exactly there when the last lock is
// released. Locks are counted, so a confirm opened over a dialog keeps the page locked until both are closed.
let locks = 0;
let savedY = 0;
let restoreTo: number | null = null;

function lock() {
  if (locks++ > 0) return;
  savedY = window.scrollY;
  restoreTo = null;
  const body = document.body;
  // Keep the layout from jumping sideways where the scrollbar disappears (desktop browsers).
  const scrollbar = window.innerWidth - document.documentElement.clientWidth;
  if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
  body.style.top = `-${savedY}px`;
  body.classList.add('scroll-locked');
}

function unlock() {
  if (locks === 0 || --locks > 0) return;
  const body = document.body;
  body.classList.remove('scroll-locked');
  body.style.top = '';
  body.style.paddingRight = '';
  window.scrollTo(0, restoreTo ?? savedY);
}

/** Where to land when the page unlocks, e.g. the top after a menu link opened another page. */
export function scrollAfterUnlock(y: number) { if (locks > 0) restoreTo = y; }

/** Lock page scrolling while `active` is true. */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    lock();
    return unlock;
  }, [active]);
}

/** True on phone-sized screens, where pickers and panels open as sheets over the page. */
export const isSheetLayout = () => window.matchMedia('(max-width: 800px)').matches;
