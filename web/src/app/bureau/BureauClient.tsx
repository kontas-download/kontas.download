'use client';
import { ExcelButton } from '@/components/ExcelButton';

import { useState } from 'react';
import { Building2 } from '@/components/icons';
import type { BureauFigures, BureauRow } from '@/lib/bureau';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';

const needsWork = (f: BureauFigures | null) => !f || f.deadlines.some(d => d.overdue) || f.documents + f.payments + f.approvalsMine + f.overdueInvoices > 0;

export function BureauClient({ rows }: { rows: BureauRow[] }) {
  const { t, lang } = useI18n();
  const [search, setSearch] = useState('');
  const [onlyWork, setOnlyWork] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // A page always shows the active company, so the company is switched first and the page is loaded anew.
  async function open(companyId: number, href: string) {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/companies/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      window.location.assign(href);
    } catch (e) { setError(e instanceof Error && e.message ? e.message : t('common.error')); setBusy(false); }
  }

  const q = search.trim().toLocaleLowerCase('lt');
  const shown = rows.filter(r => (!q || `${r.name} ${r.code ?? ''}`.toLocaleLowerCase('lt').includes(q)) && (!onlyWork || needsWork(r.figures)));
  const link = (r: BureauRow, href: string, text: string, tone = 'text-slate-200', label?: string) =>
    <button type="button" disabled={busy} onClick={() => void open(r.id, href)} aria-label={label} className={`text-left underline decoration-slate-600 underline-offset-2 hover:decoration-current disabled:opacity-50 ${tone}`}>{text}</button>;
  const count = (r: BureauRow, n: number, href: string, name: string, tone = 'font-bold text-amber-300') => n > 0 ? link(r, href, String(n), tone, `${r.name}: ${t(name)} ${n}`) : <span className="text-slate-500">0</span>;

  return <div className="space-y-6 p-4 sm:p-6 lg:p-8">
    <div>
      <h1 className="flex items-start gap-2 text-xl font-bold tracking-tight text-white sm:items-center sm:text-2xl"><Building2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400 sm:mt-0" /><span>{t('bureau.title')}</span></h1>
      <p className="mt-1 text-sm text-slate-400">{t('bureau.subtitle')}</p>
    </div>
    <div className="flex flex-wrap items-center gap-4">
      <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('bureau.search')} aria-label={t('bureau.search')} className="w-full max-w-xs rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
      <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={onlyWork} onChange={e => setOnlyWork(e.target.checked)} />{t('bureau.onlyWork')}</label>
      <span className="text-sm text-slate-400">{t('bureau.shown', { shown: shown.length, total: rows.length })}</span>
      <ExcelButton file="imoniu_suvestine" disabled={!shown.length} className="self-center" sheets={() => [{ name: t('bureau.title'), rows: shown.map(r => ({ ...r.figures, name: r.name, code: r.code, deadline: r.figures?.deadlines[0]?.due, late: r.figures?.deadlines.filter(d => d.overdue).length })),
        columns: [{ header: t('bureau.col_company'), key: 'name' }, { header: t('clients.companyCode'), key: 'code' }, { header: t('bureau.excelDeadline'), key: 'deadline' }, { header: t('bureau.excelLate'), key: 'late' }, { header: t('bureau.col_documents'), key: 'documents' }, { header: t('bureau.col_payments'), key: 'payments' }, { header: t('bureau.excelPaymentsSum'), key: 'paymentsSum', money: true }, { header: t('bureau.excelBank'), key: 'bankThrough' }, { header: t('bureau.col_approvals'), key: 'approvals' }, { header: t('bureau.col_overdue'), key: 'overdueInvoices' }, { header: t('bureau.excelOverdueSum'), key: 'overdueSum', money: true }, { header: t('bureau.excelLocked'), key: 'lockedThrough' }] }]} />
    </div>
    {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="border-b border-slate-800 text-xs text-slate-400"><tr>{['company', 'deadlines', 'documents', 'payments', 'approvals', 'overdue', 'periods'].map(c => <th key={c} scope="col" className="px-4 py-3 font-semibold">{t(`bureau.col_${c}`)}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-800">
          {shown.map(r => { const f = r.figures; return <tr key={r.id} className="align-top">
            <th scope="row" className="px-4 py-3 font-normal">{link(r, '/', r.name, 'font-semibold text-white')}{r.code && <div className="text-xs text-slate-400">{r.code}</div>}</th>
            {!f ? <td colSpan={6} className="px-4 py-3 text-rose-300">{t('bureau.failed')}</td> : <>
              <td className="px-4 py-3">{f.deadlines.length === 0 ? <span className="text-slate-500">{t('bureau.noDeadlines')}</span> : <ul className="space-y-1">{f.deadlines.map(d => <li key={`${d.code}:${d.periodEnd}`} className="whitespace-nowrap">
                {link(r, `/tax-calendar?focus=${d.code}:${d.periodEnd}`, `${d.due} ${d.code === 'FS' ? t('bureau.statements') : d.code}`, d.overdue ? 'font-semibold text-rose-300' : 'text-slate-200')}
                <span className="ml-1 text-xs text-slate-400">{d.periodStart.slice(0, 7) === d.periodEnd.slice(0, 7) ? d.periodEnd.slice(0, 7) : `${d.periodStart.slice(0, 7)} – ${d.periodEnd.slice(0, 7)}`}{d.overdue ? `, ${t('bureau.late')}` : ''}</span>
              </li>)}</ul>}</td>
              <td className="px-4 py-3">{count(r, f.documents, '/purchase-documents', 'bureau.col_documents')}</td>
              <td className="px-4 py-3">{count(r, f.payments, '/bank', 'bureau.col_payments')}{f.payments > 0 && <div className="whitespace-nowrap text-xs text-slate-400">{formatMoney(lang, f.paymentsSum)}</div>}<div className="whitespace-nowrap text-xs text-slate-400">{f.bankThrough ? t('bureau.bankThrough', { date: f.bankThrough }) : t('bureau.noBank')}</div></td>
              <td className="px-4 py-3">{count(r, f.approvals, '/approvals', 'bureau.col_approvals', f.approvalsMine ? undefined : 'text-slate-200')}{f.approvalsMine > 0 && <div className="whitespace-nowrap text-xs text-amber-300">{t('bureau.mine', { count: f.approvalsMine })}</div>}</td>
              <td className="px-4 py-3">{count(r, f.overdueInvoices, '/receivables', 'bureau.col_overdue')}{f.overdueInvoices > 0 && <div className="whitespace-nowrap text-xs text-slate-400">{formatMoney(lang, f.overdueSum)}</div>}</td>
              <td className="px-4 py-3 text-slate-200"><div className="whitespace-nowrap">{link(r, '/companies', f.lockedThrough ? t('bureau.lockedThrough', { date: f.lockedThrough }) : t('bureau.notLocked'))}</div>
                {f.openMonths !== null && f.openMonths > 0 && <div className="whitespace-nowrap text-xs text-slate-400">{t('bureau.openMonths', { count: f.openMonths })}</div>}
                {f.openYear && <div className="whitespace-nowrap text-xs">{link(r, '/year-close', t('bureau.openYear', { year: f.openYear }), 'text-amber-300')}</div>}</td>
            </>}
          </tr>; })}
          {shown.length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-400">{t('bureau.nothing')}</td></tr>}
        </tbody>
      </table>
    </div>
    <p className="text-xs text-slate-400">{t('bureau.note')}</p>
  </div>;
}
