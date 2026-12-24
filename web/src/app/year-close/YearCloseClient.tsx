'use client';
import { useCallback, useEffect, useState } from 'react';
import { FileCheck2 } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';

interface Status {
  year: number; closed: boolean; closedAt: string | null; transferred: boolean; locked: boolean; lockedThrough: string | null;
  profitBeforeTax: number; netResult: number; changedAfterClosing: boolean;
  cit: { suggested: number; rate: number; tariffCode: '1' | '2' | '3'; posted: number; provisional: boolean };
  lines: { account: string; name: string; balance: number }[];
}

interface FxLine { purchaseId: number; label: string; supplier: string; currency: string; documentRate: number; foreignOpen: number; eurOpen: number; rate: number | null; rateDate: string | null; eurRevalued: number | null; difference: number | null }
interface Fx { date: string; reversalDate: string; lines: FxLine[]; loss: number; gain: number; missingRates: string[]; posted: boolean; postedEntries: number; locked: boolean }

// Step 1: revaluation of open foreign-currency supplier debts at 31 December of the chosen year.
function FxRevaluation({ companyId, year, onChange }: { companyId: number; year: number; onChange: () => void }) {
  const { t, lang } = useI18n();
  const date = `${year}-12-31`;
  const [fx, setFx] = useState<Fx | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    setMessage('');
    const res = await fetch(`/api/fx-revaluation?date=${date}`, { cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setFx(null); setMessage(body.error || t('common.error')); return; }
    setFx(body);
  }, [date, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the debts of the chosen year
  useEffect(() => { void load(); }, [load]);
  async function act(method: 'POST' | 'DELETE') {
    if (!await askConfirm(t(method === 'POST' ? 'yearClose.fxConfirmPost' : 'yearClose.fxConfirmCancel', { date }))) return;
    setBusy(true); setMessage('');
    try {
      const res = method === 'POST'
        ? await fetch('/api/fx-revaluation', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, companyId }) })
        : await fetch(`/api/fx-revaluation?date=${date}`, { method });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage(body.error || t('common.error')); return; }
      setFx(body); onChange();
    } finally { setBusy(false); }
  }
  const money = (n: number) => formatMoney(lang, n);
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
      <div className="border-b border-slate-800 p-4">
        <h2 className="font-semibold text-white">{t('yearClose.fxTitle')}</h2>
        <p className="mt-1 text-xs text-slate-400">{t('yearClose.fxIntro', { date })}</p>
      </div>
      {message && <p role="alert" className="m-4 rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-rose-200">{message}</p>}
      {fx && (fx.lines.length === 0 ? <p className="p-4 text-slate-400">{t('yearClose.fxNone')}</p> : <>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-xs text-slate-400"><tr>
            <th className="p-2 text-left">{t('yearClose.fxDocument')}</th><th className="p-2 text-right">{t('yearClose.fxOpen')}</th><th className="p-2 text-right">{t('yearClose.fxBook')}</th>
            <th className="p-2 text-right">{t('yearClose.fxRate')}</th><th className="p-2 text-right">{t('yearClose.fxNew')}</th><th className="p-2 text-right">{t('yearClose.fxDiff')}</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-800/60">{fx.lines.map(l => (
            <tr key={l.purchaseId}>
              <td className="p-2" data-label={t('yearClose.fxDocument')}><span className="font-mono">{l.label}</span> <span className="text-slate-400">{l.supplier}</span></td>
              <td className="p-2 text-right font-mono" data-label={t('yearClose.fxOpen')}>{l.foreignOpen.toFixed(2)} {l.currency}</td>
              <td className="p-2 text-right font-mono" data-label={t('yearClose.fxBook')}>{money(l.eurOpen)}</td>
              <td className="p-2 text-right font-mono text-xs" data-label={t('yearClose.fxRate')}>{l.documentRate} → {l.rate ?? '—'}</td>
              <td className="p-2 text-right font-mono" data-label={t('yearClose.fxNew')}>{l.eurRevalued === null ? '—' : money(l.eurRevalued)}</td>
              <td className={`p-2 text-right font-mono ${(l.difference ?? 0) > 0 ? 'text-rose-400' : (l.difference ?? 0) < 0 ? 'text-emerald-400' : ''}`} data-label={t('yearClose.fxDiff')}>{l.difference === null ? '—' : money(l.difference)}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <div className="space-y-2 p-4">
          <p className="text-slate-300">{t('yearClose.fxTotals', { loss: money(fx.loss), gain: money(fx.gain) })}</p>
          {fx.missingRates.length > 0 && <p className="text-amber-300">{t('yearClose.fxMissing', { list: fx.missingRates.join(', ') })}</p>}
          {fx.posted && <p className="text-emerald-300">{t('yearClose.fxPosted', { n: fx.postedEntries, date: fx.reversalDate })}</p>}
          {!fx.posted
            ? <button type="button" disabled={busy || fx.locked || (fx.loss === 0 && fx.gain === 0)} onClick={() => act('POST')} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('yearClose.fxPost')}</button>
            : <button type="button" disabled={busy || fx.locked} onClick={() => act('DELETE')} className="rounded-lg border border-rose-700 px-4 py-2 font-semibold text-rose-200 hover:bg-rose-950 disabled:opacity-50">{t('yearClose.fxCancel')}</button>}
        </div>
      </>)}
    </section>
  );
}

export function YearCloseClient({ companyId, defaultYear }: { companyId: number; defaultYear: number }) {
  const { t, lang } = useI18n();
  const [year, setYear] = useState(defaultYear);
  const [tariff, setTariff] = useState<'1' | '2' | '3'>('1');
  const [status, setStatus] = useState<Status | null>(null);
  const [cit, setCit] = useState('');
  const [transfer, setTransfer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setMessage('');
    const res = await fetch(`/api/year-close?year=${year}&tariffCode=${tariff}`, { cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setStatus(null); setMessage(body.error || t('common.error')); return; }
    setStatus(body);
    setCit(String(Math.max(0, Math.round((body.cit.suggested - body.cit.posted) * 100) / 100)));
  }, [year, tariff, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the state of the chosen year
  useEffect(() => { void load(); }, [load]);

  async function act(method: 'POST' | 'DELETE') {
    if (!status) return;
    const ok = method === 'POST'
      ? await askConfirm(t('yearClose.confirmClose', { year: status.year, cit: Number(cit || 0).toFixed(2), n: status.lines.length }))
      : await askConfirm(t('yearClose.confirmReopen', { year: status.year }));
    if (!ok) return;
    setBusy(true); setMessage('');
    try {
      const res = method === 'POST'
        ? await fetch('/api/year-close', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: status.year, citAmount: Number(cit || 0), transfer, companyId }) })
        : await fetch(`/api/year-close?year=${status.year}`, { method });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage(body.error || t('common.error')); return; }
      await load();
    } finally { setBusy(false); }
  }

  const years = Array.from({ length: 8 }, (_, i) => defaultYear + 1 - i);
  const money = (n: number) => formatMoney(lang, n);
  const citNumber = Number(cit || 0);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><FileCheck2 className="w-6 h-6 text-emerald-400" aria-hidden />{t('yearClose.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('yearClose.intro')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
        <label className="flex flex-col gap-1">{t('yearClose.year')}
          <select value={year} onChange={e => setYear(Number(e.target.value))} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">{years.map(y => <option key={y} value={y}>{y}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1">{t('yearClose.tariff')}
          <select value={tariff} onChange={e => setTariff(e.target.value as '1' | '2' | '3')} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
            <option value="1">{t('yearClose.tariff1')}</option><option value="2">{t('yearClose.tariff2')}</option><option value="3">{t('yearClose.tariff3')}</option>
          </select>
        </label>
      </div>
      <FxRevaluation companyId={companyId} year={year} onChange={() => void load()} />
      <h2 className="pt-2 font-semibold text-white">{t('yearClose.closeTitle')}</h2>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}
      {status && (
        <>
          {status.locked && <p className="rounded-xl border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">{t('yearClose.locked', { date: status.lockedThrough || '' })}</p>}
          {status.closed && <p className="rounded-xl border border-emerald-800 bg-emerald-950/30 p-3 text-sm text-emerald-200">{t('yearClose.closedOn', { date: (status.closedAt || '').slice(0, 10) })} {status.transferred && t('yearClose.transferred')}</p>}
          {status.changedAfterClosing && <p role="alert" className="rounded-xl border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">{t('yearClose.changed')}</p>}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-200">
            <dl className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <dt className="text-slate-400">{t('yearClose.profitBeforeTax')}</dt><dd className="text-right font-mono">{money(status.profitBeforeTax)}</dd>
              <dt className="text-slate-400">{t('yearClose.citSuggested', { rate: status.cit.rate })}</dt><dd className="text-right font-mono">{money(status.cit.suggested)}</dd>
              <dt className="text-slate-400">{t('yearClose.citPosted')}</dt><dd className="text-right font-mono">{money(status.cit.posted)}</dd>
              {!status.closed && <>
                <dt className="text-slate-300"><label htmlFor="cit">{t('yearClose.citToPost')}</label><p className="text-xs text-slate-500">{t('yearClose.citHint')}</p></dt>
                <dd className="text-right"><input id="cit" type="number" min="0" step="0.01" value={cit} onChange={e => setCit(e.target.value)} className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-slate-100" /></dd>
              </>}
              <dt className="font-semibold text-white">{t('yearClose.netResult')}</dt>
              <dd className={`text-right font-mono font-semibold ${status.netResult - (status.closed ? 0 : citNumber) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{money(Math.round((status.netResult - (status.closed ? 0 : citNumber)) * 100) / 100)}</dd>
            </dl>
            {status.cit.provisional && <p className="mt-2 text-xs text-amber-300">{t('yearClose.provisional')}</p>}
          </section>
          <section className="rounded-xl border border-slate-800 bg-slate-900">
            <h2 className="border-b border-slate-800 p-4 font-semibold text-white">{t('yearClose.accounts')}</h2>
            {status.lines.length === 0
              ? <p className="p-4 text-sm text-slate-400">{status.closed ? t('yearClose.nothingLeft') : t('yearClose.empty')}</p>
              : <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('yearClose.account')}</th><th className="p-2 text-right">{t('yearClose.balance')}</th></tr></thead>
                  <tbody className="divide-y divide-slate-800/60">{status.lines.map(l => (
                    <tr key={l.account}><td className="p-2" data-label={t('yearClose.account')}><span className="font-mono">{l.account}</span> <span className="text-slate-400">{l.name}</span></td>
                      <td className="p-2 text-right font-mono" data-label={t('yearClose.balance')}>{money(Math.abs(l.balance))} {l.balance > 0 ? t('yearClose.debit') : t('yearClose.credit')}</td></tr>
                  ))}</tbody>
                </table></div>}
          </section>
          <div className="flex flex-wrap items-center gap-3">
            {!status.closed && <>
              <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={transfer} onChange={e => setTransfer(e.target.checked)} />{t('yearClose.transfer')}</label>
              <button type="button" disabled={busy || status.locked || status.lines.length === 0} onClick={() => act('POST')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('yearClose.close')}</button>
            </>}
            {status.closed && <button type="button" disabled={busy || status.locked} onClick={() => act('DELETE')} className="rounded-lg border border-rose-700 px-4 py-2 text-sm font-semibold text-rose-200 hover:bg-rose-950 disabled:opacity-50">{t('yearClose.reopen')}</button>}
          </div>
          <p className="text-xs text-slate-500">{t('yearClose.lockHint')}</p>
        </>
      )}
    </div>
  );
}
