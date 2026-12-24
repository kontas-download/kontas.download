'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/** Links such as /settings/api#bank lead to sections that appear after their data has loaded: wait for the section, open it if it is folded, scroll to it. */
export function HashScroll() {
  const pathname = usePathname();
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => clearInterval(timer);
    const start = () => {
      stop();
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id || id === 'main') return;
      let left = 25;
      // Sections above may still grow while loading, so the position is corrected for a few seconds or until the reader takes over.
      timer = setInterval(() => {
        if (left-- <= 0) return stop();
        const target = document.getElementById(id);
        if (!target) return;
        if (target instanceof HTMLDetailsElement && !target.open && !target.dataset.opened) { target.dataset.opened = '1'; target.open = true; }
        target.scrollIntoView({ block: 'start' });
      }, 200);
    };
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
    start();
    window.addEventListener('hashchange', start);
    events.forEach(e => window.addEventListener(e, stop, { passive: true }));
    return () => { stop(); window.removeEventListener('hashchange', start); events.forEach(e => window.removeEventListener(e, stop)); };
  }, [pathname]);
  return null;
}
