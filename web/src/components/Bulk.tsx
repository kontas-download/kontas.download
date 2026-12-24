'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n/client';

const button = 'rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';
export const bulkButton = button;

/** Rows ticked in a list. Only rows the filters still show count as picked: an action never touches a row that is out of sight. */
export function usePicked<T extends { id: number }>(rows: T[]) {
  const [ids, setIds] = useState<ReadonlySet<number>>(new Set());
  const picked = useMemo(() => ids.size ? rows.filter(r => ids.has(r.id)) : [], [rows, ids]);
  return {
    picked,
    has: (id: number) => ids.has(id),
    toggle: (id: number) => setIds(old => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; }),
    set: (list: T[], on: boolean) => setIds(old => { const next = new Set(old); for (const r of list) if (on) next.add(r.id); else next.delete(r.id); return next; }),
    clear: () => setIds(new Set()),
  };
}
export type Picked<T extends { id: number }> = ReturnType<typeof usePicked<T>>;

/** Ticks or unticks every row of the page. */
export function PickPage<T extends { id: number }>({ rows, pick }: { rows: T[]; pick: Picked<T> }) {
  const t = useT();
  const count = rows.filter(r => pick.has(r.id)).length, all = rows.length > 0 && count === rows.length;
  return <input type="checkbox" aria-label={t('bulk.pickPage')} title={t('bulk.pickPage')} checked={all} disabled={!rows.length}
    ref={el => { if (el) el.indeterminate = count > 0 && !all; }} onChange={() => pick.set(rows, !all)} className="h-4 w-4 cursor-pointer accent-emerald-500" />;
}

/** Stays in sight at the bottom of the window while something is ticked. */
export function BulkBar<T extends { id: number }>({ rows, pick, sum, children }: { rows: T[]; pick: Picked<T>; sum: string; children: ReactNode }) {
  const t = useT();
  if (!pick.picked.length) return null;
  return <div role="region" aria-label={t('bulk.region')} className="no-print sticky bottom-3 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-700 bg-slate-900 p-3 shadow-2xl">
    <span className="mr-2 text-sm text-slate-200" aria-live="polite">{t('bulk.picked', { count: pick.picked.length })} · <strong className="font-mono text-white">{sum}</strong></span>
    {/* One scrolling line on a phone, so that the bar does not cover the list. */}
    <div className="flex w-full gap-2 overflow-x-auto whitespace-nowrap *:shrink-0 sm:contents">{children}</div>
    <span className="flex gap-2 sm:ml-auto">
      {pick.picked.length < rows.length && <button type="button" onClick={() => pick.set(rows, true)} className={button}>{t('bulk.pickAll', { count: rows.length })}</button>}
      <button type="button" onClick={pick.clear} className={button}>{t('bulk.clear')}</button>
    </span>
  </div>;
}

export interface BulkItem { id: number; label: string }

export async function bulkRequest(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

/**
 * Asks, then does one action for every item, one after another, and shows what was not done and why.
 * Each item is its own request, so one refused document does not undo the others.
 */
export function BulkDialog<T extends BulkItem>({ title, items, skipped = 0, skippedText, confirm, disabled = false, maxFailuresInRow = Infinity, run, onClose, children }: {
  title: string; items: T[]; skipped?: number; skippedText?: string; confirm: string; disabled?: boolean; maxFailuresInRow?: number;
  run: (item: T) => Promise<unknown>; onClose: () => void; children?: ReactNode;
}) {
  const t = useT();
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask');
  const [total, setTotal] = useState(0);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState<{ label: string; text: string }[]>([]);
  const stop = useRef(false);

  async function start() {
    const list = items.slice(), errors: typeof failed = [];
    stop.current = false; setTotal(list.length); setDone(0); setFailed([]); setState('busy');
    let inRow = 0, n = 0;
    for (const item of list) {
      if (stop.current || inRow >= maxFailuresInRow) break;
      try { await run(item); inRow = 0; } catch (err) {
        errors.push({ label: item.label, text: err instanceof Error && err.message ? err.message : t('common.error') }); setFailed(errors.slice()); inRow++;
        // No answer at all: the rest would end the same way.
        if (err instanceof TypeError) stop.current = true;
      }
      setDone(++n);
    }
    setState('done');
  }

  const left = total - done;
  return <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
    <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
      <h2 className="border-b border-slate-800 px-4 py-3 text-lg font-semibold text-white sm:px-6">{title}</h2>
      <div className="space-y-4 overflow-y-auto px-4 py-4 text-sm text-slate-200 sm:px-6">
        {state === 'ask' ? <>
          {children}
          {skipped > 0 && <p className="rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-amber-200">{t('bulk.skipped', { count: skipped })} {skippedText}</p>}
        </> : <>
          <p role="status">{state === 'busy' ? t('bulk.progress', { done, total }) : t('bulk.result', { ok: done - failed.length, failed: failed.length })}</p>
          <progress value={done} max={total} className="h-2 w-full accent-emerald-500" aria-label={title} />
          {state === 'done' && left > 0 && <p className="text-amber-200">{t('bulk.left', { count: left })}</p>}
          {failed.length > 0 && <ul role="alert" className="space-y-1 rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-rose-200">{failed.map((f, i) => <li key={i}><strong>{f.label}</strong>: {f.text}</li>)}</ul>}
        </>}
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-800 px-4 py-3 sm:px-6">
        {state === 'busy' ? <button type="button" onClick={() => { stop.current = true; }} className={button}>{t('bulk.stop')}</button>
          : <button type="button" autoFocus onClick={onClose} className={button}>{t(state === 'ask' ? 'common.cancel' : 'common.close')}</button>}
        {state === 'ask' && <button type="button" disabled={disabled || !items.length} onClick={() => void start()} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{confirm} ({items.length})</button>}
      </div>
    </div>
  </div>;
}
