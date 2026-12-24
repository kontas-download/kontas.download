'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { BulkDialog, bulkRequest } from './Bulk';
import { useT } from '@/lib/i18n/client';
import type { EmailRow } from '@/lib/invoice-bulk';

const looksLikeEmail = (v: string) => /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(v.trim());

/** Sends the picked invoices, each to its own buyer. An invoice that was already sent is left out until it is ticked on purpose. */
export function BulkEmail({ companyId, ids, onClose }: { companyId: number; ids: number[]; onClose: () => void }) {
  const t = useT();
  const [rows, setRows] = useState<(EmailRow & { on: boolean; requestId: string })[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState('');
  // The list of the moment the dialog was opened.
  const [asked] = useState(ids);
  useEffect(() => {
    let cancelled = false;
    bulkRequest('/api/invoices/bulk-email', { companyId, ids: asked }).then((d: { configured: boolean; rows: EmailRow[] }) => {
      if (cancelled) return;
      setConfigured(d.configured); setRows(d.rows.map(r => ({ ...r, on: !r.previous && Boolean(r.to), requestId: crypto.randomUUID() })));
    }).catch(e => { if (!cancelled) setError(e.message || t('common.error')); });
    return () => { cancelled = true; };
  }, [companyId, asked, t]);
  const change = (id: number, patch: Partial<{ on: boolean; to: string }>) => setRows(list => list?.map(r => r.id === id ? { ...r, ...patch } : r) ?? null);
  const items = useMemo(() => (rows ?? []).filter(r => r.on && looksLikeEmail(r.to)).map(r => ({ ...r, label: r.number })), [rows]);
  return <BulkDialog title={t('bulk.email')} items={items} confirm={t('bulk.emailDo')} disabled={!configured} maxFailuresInRow={3} onClose={onClose}
    run={r => bulkRequest(`/api/invoices/${r.id}/email`, { to: r.to.trim(), subject: r.subject, text: r.text, lang: r.lang, requestId: r.requestId })}>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {!configured && <p role="alert" className="rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-amber-200">{t('bulk.emailNoSmtp')} <Link href="/settings/mail" className="underline">{t('settings.mailTitle')}</Link></p>}
    {!rows && !error && <p>{t('common.loading')}</p>}
    {rows && <>
      <p className="text-slate-400">{t('bulk.emailHint')}</p>
      <ul className="divide-y divide-slate-800">{rows.map(r => <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
        <label className="flex w-40 items-center gap-2 font-mono text-white"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={r.on} onChange={e => change(r.id, { on: e.target.checked })} />{r.number}</label>
        <input type="email" aria-label={t('bulk.emailTo', { doc: r.number })} value={r.to} placeholder={t('bulk.emailMissing')} onChange={e => change(r.id, { to: e.target.value, ...(looksLikeEmail(e.target.value) && !r.previous ? { on: true } : {}) })}
          className={`min-w-0 flex-1 basis-56 rounded-lg border bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-emerald-500 focus:outline-none ${r.on && !looksLikeEmail(r.to) ? 'border-rose-500' : 'border-slate-700'}`} />
        {r.previous && <span className={`w-full text-xs ${r.previous.sent ? 'text-sky-300' : 'text-amber-300'}`}>{t(r.previous.sent ? 'bulk.emailSent' : 'bulk.emailUncertain', { date: new Date(r.previous.at).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }), to: r.previous.to })}</span>}
      </li>)}</ul>
      {items[0] && <details className="rounded-lg border border-slate-800 p-3"><summary className="cursor-pointer text-slate-300">{t('bulk.emailPreview', { doc: items[0].number })}</summary>
        <p className="mt-2 font-semibold text-white">{items[0].subject}</p><p className="mt-1 whitespace-pre-line text-slate-300">{items[0].text}</p></details>}
    </>}
  </BulkDialog>;
}
