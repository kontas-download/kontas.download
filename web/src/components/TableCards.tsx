'use client';

import { useEffect } from 'react';
import { cellLabels } from '@/lib/table-cards';

/**
 * Tables with the class `cards` become a list of cards on a phone (styles in globals.css).
 * Each cell shows its column name there; this component copies the names from the table head, so pages do not repeat them.
 */
export function TableCards() {
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 767px)');
    let frame = 0;
    let retry = 0;
    // A streamed page segment is hydrated after the layout: changing its server HTML before that makes React report a mismatch.
    // A table React has not yet attached its fiber to is left alone and labelled on the next pass.
    const hydrated = (el: Element) => Object.keys(el).some(k => k.startsWith('__reactFiber$'));
    const label = () => {
      frame = 0;
      let pending = false;
      for (const table of document.querySelectorAll<HTMLTableElement>('table.cards')) {
        if (!hydrated(table)) { pending = true; continue; }
        const head = table.tHead?.rows[table.tHead.rows.length - 1];
        const names = head ? cellLabels([...head.cells].map(th => ({ text: th.textContent ?? '', span: th.colSpan }))) : [];
        for (const body of table.tBodies) for (const row of body.rows) {
          let column = 0;
          for (const cell of row.cells) {
            const name = cell.colSpan > 1 ? '' : names[column] ?? '';
            column += cell.colSpan;
            const controls = cell.querySelectorAll('button, a, input, select, img').length;
            const empty = cell.colSpan === 1 && !controls && /^[\s–—-]*$/.test(cell.textContent ?? '');
            if (cell.dataset.label !== name) cell.dataset.label = name;
            if (cell.hasAttribute('data-empty') !== empty) cell.toggleAttribute('data-empty', empty);
            // A lone expand button or a checkbox goes to the row of actions at the end of the card.
            const tool = controls === 1 && !cell.textContent?.trim() && !cell.querySelector('select, input:not([type="checkbox"])');
            if (cell.hasAttribute('data-tool') !== tool) cell.toggleAttribute('data-tool', tool);
            const wide = cell.colSpan > 1 || cell.querySelectorAll('button, a').length > 1;
            if (cell.hasAttribute('data-wide') !== wide) cell.toggleAttribute('data-wide', wide);
          }
        }
      }
      if (pending && !retry) retry = window.setTimeout(() => { retry = 0; schedule(); }, 150);
    };
    const schedule = () => { if (phone.matches && !frame) frame = requestAnimationFrame(label); };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    phone.addEventListener('change', schedule);
    schedule();
    return () => { observer.disconnect(); phone.removeEventListener('change', schedule); cancelAnimationFrame(frame); clearTimeout(retry); };
  }, []);
  return null;
}
