'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DocumentTalk } from '@/components/DocumentTalk';
import { BulkBar, BulkDialog, bulkButton, bulkRequest, usePicked } from '@/components/Bulk';
import { FileCheck2 } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import type { QueueRow, RouteStep } from '@/lib/approvals';

type Row = QueueRow & { documents: { id: number; role: string }[] };
interface Data { route: RouteStep[]; queue: Row[]; users: { id: number; name: string }[]; admin: boolean }
const card = 'space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6';
const button = 'rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';
const field = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none';

function RouteEditor({ data, companyId, onSaved }: { data: Data; companyId: number; onSaved: (d: Data) => void }) {
  const { t } = useI18n();
  const [steps, setSteps] = useState(data.route.map(s => ({ userId: s.disabled ? 0 : s.userId, fromAmount: String(s.fromAmount) })));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const change = (i: number, patch: Partial<{ userId: number; fromAmount: string }>) => setSteps(list => list.map((s, n) => n === i ? { ...s, ...patch } : s));
  const free = data.users.filter(u => !steps.some(s => s.userId === u.id));
  async function save() {
    setBusy(true); setMessage(null);
    try {
      const res = await fetch('/api/approvals', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, steps: steps.map(s => ({ userId: s.userId, fromAmount: Number(s.fromAmount || 0) })) }) });
      const next = await res.json();
      if (!res.ok) throw new Error(next.error);
      onSaved(next); setMessage({ ok: true, text: t('approvals.routeSaved') });
    } catch (e) { setMessage({ ok: false, text: e instanceof Error && e.message ? e.message : t('common.error') }); } finally { setBusy(false); }
  }
  return <div className="space-y-3">
    <ol className="space-y-2">{steps.map((s, i) => <li key={i} className="flex flex-wrap items-end gap-2">
      <span className="py-2 text-sm text-slate-400">{i + 1}.</span>
      <label className="text-xs text-slate-400">{t('approvals.approver')}
        <select value={s.userId} onChange={e => change(i, { userId: Number(e.target.value) })} className={`${field} mt-1 block`}>
          {!s.userId && <option value={0}>—</option>}
          {data.users.filter(u => u.id === s.userId || free.includes(u)).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>
      <label className="text-xs text-slate-400">{t('approvals.fromAmount')}
        <input type="number" min={0} step="0.01" value={s.fromAmount} onChange={e => change(i, { fromAmount: e.target.value })} className={`${field} mt-1 block w-32`} />
      </label>
      <button type="button" onClick={() => setSteps(list => list.filter((_, n) => n !== i))} className={button}>{t('approvals.removeStep')}</button>
    </li>)}</ol>
    {message && <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={!free.length || steps.length >= 10} onClick={() => setSteps(list => [...list, { userId: free[0].id, fromAmount: '0' }])} className={button}>{t('approvals.addStep')}</button>
      <button type="button" disabled={busy || steps.some(s => !s.userId)} onClick={() => void save()} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{t('common.save')}</button>
    </div>
  </div>;
}

export function ApprovalsClient({ companyId }: { companyId: number }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [approving, setApproving] = useState<Row[] | null>(null);
  const mine = useMemo(() => (data?.queue ?? []).filter(r => r.mine), [data]);
  const pick = usePicked<Row>(mine);
  const label = (r: Row) => `${r.clientName || '—'} · ${[r.series, r.number].filter(Boolean).join(' ')}`;
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/approvals', { cache: 'no-store' }), next = await res.json();
      if (!res.ok) throw new Error(next.error);
      setData(next);
    } catch (e) { setError(e instanceof Error && e.message ? e.message : t('common.error')); }
  }, [t]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const list = (rows: Row[], empty: string) => rows.length === 0 ? <p className="text-sm text-slate-400">{t(empty)}</p> : <ul className="divide-y divide-slate-800">{rows.map(r => <li key={r.id} className="space-y-3 py-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      {r.mine && <input type="checkbox" aria-label={t('bulk.pickRow', { doc: label(r) })} checked={pick.has(r.id)} onChange={() => pick.toggle(r.id)} className="mt-1 h-4 w-4 cursor-pointer accent-emerald-500" />}
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-white">{label(r)}</p>
        <p className="text-xs text-slate-400">{r.purchaseDate}{r.notes ? ` · ${r.notes}` : ''}</p>
        {!r.mine && r.waitingFor && <p className={`text-xs ${r.waitingDisabled ? 'text-rose-300' : 'text-slate-400'}`}>{t(r.waitingDisabled ? 'approvals.waitsDisabled' : 'approvals.waitsFor', { name: r.waitingFor })}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-bold text-white">{formatMoney(lang, r.sumWithVat)}</span>
        {r.documents.map(d => <a key={d.id} href={`/api/purchase-documents/${d.id}/file`} target="_blank" rel="noreferrer" className={button}>{t('docs.openOriginal')}</a>)}
        <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className={button}>{t(r.mine ? 'approvals.review' : 'approvals.details')}</button>
      </div>
    </div>
    {open === r.id && <DocumentTalk companyId={companyId} type="PURCHASE" id={r.id} sum={r.sumWithVat} onChange={talk => { if (talk.state !== r.state || talk.canDecide !== r.mine) void load(); }} />}
  </li>)}</ul>;

  const queue = data?.queue ?? [];
  return <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
    <div>
      <h1 className="flex items-start gap-2 text-xl font-bold tracking-tight text-white sm:items-center sm:text-2xl"><FileCheck2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400 sm:mt-0" /><span>{t('approvals.title')}</span></h1>
      <p className="mt-1 text-sm text-slate-400">{t('approvals.subtitle')}</p>
    </div>
    {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
    {data && <>
      {data.route.length === 0 && <p className="rounded-lg border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">{t(data.admin ? 'approvals.offAdmin' : 'approvals.off')}</p>}
      <section aria-labelledby="mine" className={card}><h2 id="mine" className="text-lg font-semibold text-white">{t('approvals.mine')}</h2>{list(mine, 'approvals.noneMine')}
        <BulkBar rows={mine} pick={pick} sum={formatMoney(lang, pick.picked.reduce((a, r) => a + r.sumWithVat, 0))}>
          <button type="button" onClick={() => setApproving(pick.picked)} className={bulkButton}>{t('bulk.approve')}</button>
        </BulkBar>
        {approving && <BulkDialog title={t('bulk.approve')} items={approving.map(r => ({ ...r, label: label(r) }))} confirm={t('bulk.approveDo')} onClose={() => { setApproving(null); void load(); }}
          run={r => bulkRequest('/api/document-comments', { companyId, type: 'PURCHASE', id: r.id, action: 'approve', sum: r.sumWithVat })}>
          <p className="text-slate-400">{t('bulk.approveHint')}</p>
          <ul className="divide-y divide-slate-800">{approving.map(r => <li key={r.id} className="flex justify-between gap-3 py-1.5"><span>{label(r)}</span><span className="font-mono font-bold text-white">{formatMoney(lang, r.sumWithVat)}</span></li>)}</ul>
        </BulkDialog>}
      </section>
      <section aria-labelledby="others" className={card}><h2 id="others" className="text-lg font-semibold text-white">{t('approvals.others')}</h2>{list(queue.filter(r => !r.mine && r.state === 'PENDING'), 'approvals.noneOthers')}</section>
      <section aria-labelledby="rejected" className={card}><h2 id="rejected" className="text-lg font-semibold text-white">{t('approvals.rejected')}</h2>{list(queue.filter(r => r.state === 'REJECTED'), 'approvals.noneRejected')}</section>
      <section id="approval-route" aria-labelledby="route" className={card}>
        <h2 id="route" className="text-lg font-semibold text-white">{t('approvals.route')}</h2>
        <p className="text-sm text-slate-400">{t('approvals.routeHint')}</p>
        {data.admin ? <RouteEditor data={data} companyId={companyId} onSaved={setData} />
          : <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-200">{data.route.map(s => <li key={s.userId}>{s.name}{s.fromAmount > 0 ? ` (${t('approvals.from', { amount: formatMoney(lang, s.fromAmount) })})` : ''}</li>)}</ol>}
      </section>
    </>}
  </div>;
}
