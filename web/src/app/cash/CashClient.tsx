'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { Wallet } from '@/components/icons';
import { useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';
import { openCashOrder } from '@/components/cash-order';
import type { CashBook } from '@/lib/cash-book';

const field = 'h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100';

// Cash book of a period (all ledger movements of account 272) with the cash order of every movement.
export function CashClient({ initial }: { initial: CashBook }) {
  const { t, lang } = useI18n();
  const [book, setBook] = useState(initial);
  const [period, setPeriod] = useState({ from: initial.from, to: initial.to });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const money = (n: number) => n.toLocaleString(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  async function run(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(e instanceof Error ? e.message : t('common.error')); } finally { setBusy(false); } }
  async function load(p: { from: string; to: string }) {
    const res = await fetch(`/api/cash?from=${p.from}&to=${p.to}`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('common.error'));
    setBook(data);
  }
  const issue = (source: string) => run(async () => { await openCashOrder(source, t('common.error')); await load(book); });

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><Wallet className="w-6 h-6 mt-0.5 shrink-0 sm:mt-0 text-emerald-400" aria-hidden />{t('cash.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('cash.intro')} <Link href="/help/cash-book" className="text-emerald-300 underline">{t('cash.help')}</Link></p>
      </div>
      <div className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
        <label>{t('cash.from')}<input type="date" value={period.from} max={period.to} onChange={e => setPeriod(p => ({ ...p, from: e.target.value }))} className={`${field} mt-1 block`} /></label>
        <label>{t('cash.to')}<input type="date" value={period.to} min={period.from} onChange={e => setPeriod(p => ({ ...p, to: e.target.value }))} className={`${field} mt-1 block`} /></label>
        <button disabled={busy || !period.from || !period.to || period.from > period.to} onClick={() => run(() => load(period))} className="h-9 rounded-lg border border-slate-700 px-4 text-sm font-semibold hover:bg-slate-800 transition-colors disabled:opacity-50">{t('cash.show')}</button>
        <a href={`/api/cash/pdf?from=${book.from}&to=${book.to}`} target="_blank" rel="noopener" className="sm:ml-auto inline-flex h-9 items-center rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors">{t('cash.bookPdf')}</a>
        <ExcelButton file="kasos_knyga" className="self-end" sheets={() => [{ name: t('cash.title'), title: [t('cash.title'), `${book.from} – ${book.to}`],
          rows: [{ party: t('cash.opening'), balance: book.opening, bold: true }, ...book.rows.map(r => ({ ...r, in: r.type === 'IN' ? r.amount : null, out: r.type === 'OUT' ? r.amount : null, order: r.order?.label }))],
          total: { party: t('cash.closing'), in: book.income, out: book.expense, balance: book.closing },
          columns: [{ header: t('cash.date'), key: 'date' }, { header: t('ledger.docNo'), key: 'docNumber' }, { header: t('cash.party'), key: 'party' }, { header: t('ledger.csvDescription'), key: 'description' }, { header: t('cash.account'), key: 'account' }, { header: t('cash.income'), key: 'in', money: true }, { header: t('cash.expense'), key: 'out', money: true }, { header: t('cash.balance'), key: 'balance', money: true }, { header: t('cash.order'), key: 'order' }] }]} />
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-700 bg-rose-950/30 p-2 text-sm text-rose-200">{error}</p>}
      {book.negativeOn && <p role="alert" className="rounded-lg border border-amber-700 bg-amber-950/30 p-2 text-sm text-amber-200">{t('cash.negative', { date: book.negativeOn })}</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <table className="cards w-full text-sm text-slate-200">
          <thead className="text-left text-xs text-slate-400"><tr>
            <th className="p-3">{t('cash.date')}</th><th className="p-3">{t('cash.party')}</th><th className="p-3">{t('cash.account')}</th>
            <th className="p-3 text-right">{t('cash.income')}</th><th className="p-3 text-right">{t('cash.expense')}</th><th className="p-3 text-right">{t('cash.balance')}</th><th className="p-3">{t('cash.order')}</th>
          </tr></thead>
          <tbody>
            <tr className="border-t border-slate-800 text-slate-400"><td className="p-3" colSpan={5}>{t('cash.opening')}</td><td className="p-3 text-right font-mono">{money(book.opening)}</td><td /></tr>
            {book.rows.length === 0 && <tr className="border-t border-slate-800"><td className="p-3 text-slate-400" colSpan={7}>{t('cash.none')}</td></tr>}
            {book.rows.map((r, i) => (
              <tr key={i} className="border-t border-slate-800">
                <td className="whitespace-nowrap p-3">{r.date}</td>
                <td className="p-3"><div className="font-semibold">{r.party || '—'}</div><div className="text-xs text-slate-400">{[r.docNumber, r.description].filter(Boolean).join(' · ')}</div></td>
                <td className="p-3 font-mono">{r.account}</td>
                <td className="p-3 text-right font-mono text-emerald-300">{r.type === 'IN' ? money(r.amount) : ''}</td>
                <td className="p-3 text-right font-mono text-rose-300">{r.type === 'OUT' ? money(r.amount) : ''}</td>
                <td className="p-3 text-right font-mono">{money(r.balance)}</td>
                <td className="whitespace-nowrap p-3">{r.order
                  ? <a href={`/api/cash/orders/${r.order.id}/pdf`} target="_blank" rel="noopener" className="font-semibold text-emerald-300 underline">{r.order.label}</a>
                  : <button disabled={busy} onClick={() => issue(r.source)} className="rounded-lg border border-slate-700 px-2 py-1 text-xs font-semibold disabled:opacity-50 hover:bg-slate-800 transition-colors">{t('cash.issue')}</button>}</td>
              </tr>))}
            <tr className="border-t border-slate-700 font-bold"><td className="p-3" colSpan={3}>{t('cash.closing')}</td><td className="p-3 text-right font-mono">{money(book.income)}</td><td className="p-3 text-right font-mono">{money(book.expense)}</td><td className="p-3 text-right font-mono">{money(book.closing)}</td><td /></tr>
          </tbody>
        </table>
      </div>
      {book.cancelled.length > 0 && <div className="text-xs text-slate-400"><strong>{t('cash.cancelled')}</strong> {book.cancelled.map(o => <a key={o.id} href={`/api/cash/orders/${o.id}/pdf`} target="_blank" rel="noopener" className="ml-2 underline">{o.label} ({o.date}, {money(o.amount)} €)</a>)}</div>}
    </div>
  );
}
