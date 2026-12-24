'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { useCallback, useEffect, useState } from 'react';
import { UserCheck } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';

interface Emp { id: number; name: string; active: number; startDate: string | null; vacationDaysPerYear: number; vacationBalanceDays: number | null; vacationBalanceDate: string | null; unused: number | null }
interface Leave { id: number; employeeName: string; dateFrom: string; dateTo: string; kind: string; workDays: number; dailyAverage: number | null; pay: number | null; note: string | null }
interface Proposal { workDays: number; pay: number | null; unusedBefore: number | null; average: { daily: number | null; months: { year: number; month: number; gross: number; workDays: number }[] } }
interface Reserve { date: string; lines: { employeeId: number; name: string; unused: number | null; daily: number | null; rate: number | null; base: number | null; reserve: number | null; missing: string | null }[]; total: number; incomplete: boolean; balance: number; difference: number; posted: number | null; locked: boolean }

export function VacationsClient({ companyId, today }: { companyId: number; today: string }) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<'employees' | 'leaves' | 'reserve'>('employees');
  const [date, setDate] = useState(today);
  const [emps, setEmps] = useState<Emp[]>([]);
  const [edit, setEdit] = useState<{ id: number; perYear: string; balance: string; balanceDate: string } | null>(null);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [form, setForm] = useState({ employeeId: '', dateFrom: '', dateTo: '', kind: 'ANNUAL', workDays: '', dailyAverage: '', note: '' });
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [reserveDate, setReserveDate] = useState(`${Number(today.slice(0, 4)) - (today.slice(5) < '12-31' ? 1 : 0)}-12-31`);
  const [reserve, setReserve] = useState<Reserve | null>(null);
  const [message, setMessage] = useState('');
  const money = (n: number) => formatMoney(lang, n);
  const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100';

  const call = useCallback(async (url: string, init?: RequestInit) => {
    setMessage('');
    const res = await fetch(url, { cache: 'no-store', ...init });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return null; }
    return body;
  }, [t]);
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, ...(body as object) }) });
  const loadEmps = useCallback(async () => { const b = await call(`/api/vacations/employees?date=${date}`); if (b) setEmps(b); }, [call, date]);
  const loadLeaves = useCallback(async () => { const b = await call(`/api/vacations?year=${year}`); if (b) setLeaves(b); }, [call, year]);
  const loadReserve = useCallback(async () => { const b = await call(`/api/vacations/reserve?date=${reserveDate}`); if (b) setReserve(b); }, [call, reserveDate]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the data of the open tab
  useEffect(() => { void loadEmps(); if (tab === 'leaves') void loadLeaves(); if (tab === 'reserve') void loadReserve(); }, [tab, loadEmps, loadLeaves, loadReserve]);
  useEffect(() => {
    if (!form.employeeId || !form.dateFrom || !form.dateTo || form.dateTo < form.dateFrom) return;
    void (async () => {
      const res = await fetch(`/api/vacations?employeeId=${form.employeeId}&dateFrom=${form.dateFrom}&dateTo=${form.dateTo}`, { cache: 'no-store' });
      setProposal(res.ok ? await res.json() : null);
    })();
  }, [form.employeeId, form.dateFrom, form.dateTo]);

  async function saveSettings() {
    if (!edit) return;
    if (await call('/api/vacations/employees', json('PUT', { id: edit.id, vacationDaysPerYear: edit.perYear, vacationBalanceDays: edit.balance, vacationBalanceDate: edit.balanceDate }))) { setEdit(null); await loadEmps(); }
  }
  async function addLeave() {
    if (await call('/api/vacations', json('POST', form))) { setForm({ ...form, dateFrom: '', dateTo: '', workDays: '', dailyAverage: '', note: '' }); setProposal(null); await loadLeaves(); }
  }
  async function removeLeave(l: Leave) {
    if (!await askConfirm(t('vacations.confirmDelete', { name: l.employeeName, from: l.dateFrom }))) return;
    if (await call(`/api/vacations?id=${l.id}`, { method: 'DELETE' })) await loadLeaves();
  }
  async function reserveAct(method: 'POST' | 'DELETE') {
    if (!await askConfirm(t(method === 'POST' ? 'vacations.confirmPost' : 'vacations.confirmCancel', { date: reserveDate }))) return;
    const b = method === 'POST' ? await call('/api/vacations/reserve', json('POST', { date: reserveDate })) : await call(`/api/vacations/reserve?date=${reserveDate}`, { method: 'DELETE' });
    if (b) setReserve(b);
  }
  const tabBtn = (id: typeof tab, label: string) => <button type="button" onClick={() => setTab(id)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === id ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}>{label}</button>;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><UserCheck className="w-6 h-6 text-emerald-400" aria-hidden />{t('vacations.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('vacations.intro')}</p>
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-800 bg-slate-900 p-2">{tabBtn('employees', t('vacations.tabEmployees'))}{tabBtn('leaves', t('vacations.tabLeaves'))}{tabBtn('reserve', t('vacations.tabReserve'))}
        <ExcelButton file="atostogos" className="ml-auto" disabled={!(tab === 'employees' ? emps.length : tab === 'leaves' ? leaves.length : reserve?.lines.length)} sheets={() => [
          tab === 'employees' ? { name: t('vacations.tabEmployees'), title: [t('vacations.tabEmployees'), date], rows: emps as unknown as Record<string, unknown>[], columns: [{ header: t('vacations.employee'), key: 'name' }, { header: t('vacations.perYear'), key: 'vacationDaysPerYear' }, { header: t('vacations.balance'), key: 'vacationBalanceDays' }, { header: t('vacations.unused'), key: 'unused' }] }
          : tab === 'leaves' ? { name: t('vacations.tabLeaves'), rows: leaves.map(l => ({ ...l, kind: t(`vacations.kind_${l.kind}`) })), columns: [{ header: t('vacations.employee'), key: 'employeeName' }, { header: t('vacations.from'), key: 'dateFrom' }, { header: t('vacations.to'), key: 'dateTo' }, { header: t('vacations.kind'), key: 'kind' }, { header: t('vacations.workDays'), key: 'workDays' }, { header: t('vacations.daily'), key: 'dailyAverage', money: true }, { header: t('vacations.pay'), key: 'pay', money: true }, { header: t('vacations.excelNote'), key: 'note' }] }
          : { name: t('vacations.tabReserve'), title: [t('vacations.tabReserve'), reserve?.date ?? ''], rows: (reserve?.lines ?? []) as unknown as Record<string, unknown>[], total: { name: t('table.total'), reserve: reserve?.total }, columns: [{ header: t('vacations.employee'), key: 'name' }, { header: t('vacations.unused'), key: 'unused' }, { header: t('vacations.daily'), key: 'daily', money: true }, { header: `${t('vacations.rate')}, %`, key: 'rate' }, { header: t('vacations.reserve'), key: 'reserve', money: true }] },
        ]} /></div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}

      {tab === 'employees' && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-800 p-4">
            <label className="flex flex-col gap-1 text-slate-300">{t('vacations.unusedOn')}<input type="date" value={date} onChange={e => setDate(e.target.value)} className={input} /></label>
            <p className="max-w-xl text-xs text-slate-400">{t('vacations.balanceHint')}</p>
          </div>
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('vacations.employee')}</th><th className="p-2 text-right">{t('vacations.perYear')}</th><th className="p-2 text-left">{t('vacations.balance')}</th><th className="p-2 text-right">{t('vacations.unused')}</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-800/60">{emps.map(e => edit?.id === e.id ? (
              <tr key={e.id}>
                <td className="p-2">{e.name}</td>
                <td className="p-2 text-right"><input inputMode="decimal" value={edit.perYear} onChange={x => setEdit({ ...edit, perYear: x.target.value })} aria-label={t('vacations.perYear')} className={`${input} w-20 text-right`} /></td>
                <td className="p-2"><div className="flex flex-wrap gap-2"><input inputMode="decimal" value={edit.balance} onChange={x => setEdit({ ...edit, balance: x.target.value })} aria-label={t('vacations.balanceDays')} placeholder={t('vacations.balanceDays')} className={`${input} w-24 text-right`} /><input type="date" value={edit.balanceDate} onChange={x => setEdit({ ...edit, balanceDate: x.target.value })} aria-label={t('vacations.balanceDate')} className={input} /></div></td>
                <td />
                <td className="p-2 text-right whitespace-nowrap"><button type="button" onClick={saveSettings} className="px-2 font-semibold text-emerald-300">{t('vacations.save')}</button><button type="button" onClick={() => setEdit(null)} className="px-2 text-slate-400">{t('vacations.cancel')}</button></td>
              </tr>
            ) : (
              <tr key={e.id} className={e.active ? '' : 'opacity-50'}>
                <td className="p-2" data-label={t('vacations.employee')}>{e.name}{!e.startDate && !e.vacationBalanceDate && <span className="ml-2 text-xs text-amber-300">{t('vacations.noStart')}</span>}</td>
                <td className="p-2 text-right font-mono" data-label={t('vacations.perYear')}>{e.vacationDaysPerYear}</td>
                <td className="p-2 text-slate-400" data-label={t('vacations.balance')}>{e.vacationBalanceDate ? t('vacations.balanceOn', { days: e.vacationBalanceDays ?? 0, date: e.vacationBalanceDate }) : e.startDate ? t('vacations.fromStart', { date: e.startDate }) : '—'}</td>
                <td className="p-2 text-right font-mono" data-label={t('vacations.unused')}>{e.unused ?? '—'}</td>
                <td className="p-2 text-right"><button type="button" onClick={() => setEdit({ id: e.id, perYear: String(e.vacationDaysPerYear), balance: e.vacationBalanceDays === null ? '' : String(e.vacationBalanceDays), balanceDate: e.vacationBalanceDate || '' })} className="px-2 text-emerald-300">{t('vacations.edit')}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {tab === 'leaves' && (<>
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
          <h2 className="mb-3 font-semibold text-white">{t('vacations.newLeave')}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">{t('vacations.employee')}<select value={form.employeeId} onChange={e => setForm({ ...form, employeeId: e.target.value })} className={input}><option value="" />{emps.filter(e => e.active).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
            <label className="flex flex-col gap-1">{t('vacations.from')}<input type="date" value={form.dateFrom} onChange={e => setForm({ ...form, dateFrom: e.target.value })} className={input} /></label>
            <label className="flex flex-col gap-1">{t('vacations.to')}<input type="date" value={form.dateTo} onChange={e => setForm({ ...form, dateTo: e.target.value })} className={input} /></label>
            <label className="flex flex-col gap-1">{t('vacations.kind')}<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className={input}>{['ANNUAL', 'UNPAID', 'OTHER'].map(k => <option key={k} value={k}>{t(`vacations.kind_${k}`)}</option>)}</select></label>
            <label className="flex flex-col gap-1">{t('vacations.workDays')}<input inputMode="decimal" value={form.workDays} placeholder={proposal ? String(proposal.workDays) : ''} onChange={e => setForm({ ...form, workDays: e.target.value })} className={`${input} w-24 text-right`} /></label>
            <label className="flex flex-col gap-1">{t('vacations.daily')}<input inputMode="decimal" value={form.dailyAverage} placeholder={proposal?.average.daily != null ? String(proposal.average.daily) : ''} onChange={e => setForm({ ...form, dailyAverage: e.target.value })} className={`${input} w-28 text-right`} /></label>
            <button type="button" onClick={addLeave} disabled={!form.employeeId || !form.dateFrom || !form.dateTo} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('vacations.add')}</button>
          </div>
          {proposal && (
            <div className="mt-3 space-y-1 text-xs text-slate-400">
              <p>{t('vacations.averageFrom', { months: proposal.average.months.map(m => `${m.year}-${String(m.month).padStart(2, '0')}: ${money(m.gross)} / ${m.workDays} d.`).join('; ') })}</p>
              <p className="text-slate-200">{proposal.pay === null ? <span className="text-amber-300">{t('vacations.noEarnings')}</span> : t('vacations.payIs', { pay: money(proposal.pay), days: proposal.workDays })}{proposal.unusedBefore !== null && ` · ${t('vacations.unusedBefore', { days: proposal.unusedBefore })}`}</p>
            </div>
          )}
        </section>
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex items-center gap-3 border-b border-slate-800 p-4"><label className="flex items-center gap-2 text-slate-300">{t('vacations.year')}<input type="number" value={year} onChange={e => setYear(Number(e.target.value))} className={`${input} w-24`} /></label></div>
          {leaves.length === 0 ? <p className="p-4 text-slate-400">{t('vacations.noLeaves')}</p> : (
            <div className="overflow-x-auto"><table className="w-full">
              <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('vacations.employee')}</th><th className="p-2 text-left">{t('vacations.period')}</th><th className="p-2 text-left">{t('vacations.kind')}</th><th className="p-2 text-right">{t('vacations.workDays')}</th><th className="p-2 text-right">{t('vacations.daily')}</th><th className="p-2 text-right">{t('vacations.pay')}</th><th /></tr></thead>
              <tbody className="divide-y divide-slate-800/60">{leaves.map(l => (
                <tr key={l.id}>
                  <td className="p-2" data-label={t('vacations.employee')}>{l.employeeName}</td>
                  <td className="p-2 font-mono text-xs" data-label={t('vacations.period')}>{l.dateFrom} – {l.dateTo}</td>
                  <td className="p-2" data-label={t('vacations.kind')}>{t(`vacations.kind_${l.kind}`)}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.workDays')}>{l.workDays}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.daily')}>{l.dailyAverage ?? '—'}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.pay')}>{l.pay === null ? '—' : money(l.pay)}</td>
                  <td className="p-2 text-right"><button type="button" onClick={() => removeLeave(l)} className="px-2 text-rose-300">{t('vacations.delete')}</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      </>)}

      {tab === 'reserve' && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-800 p-4">
            <label className="flex flex-col gap-1 text-slate-300">{t('vacations.reserveDate')}<input type="date" value={reserveDate} onChange={e => setReserveDate(e.target.value)} className={input} /></label>
            <p className="max-w-2xl text-xs text-slate-400">{t('vacations.reserveHint')}</p>
          </div>
          {reserve && (<>
            <div className="overflow-x-auto"><table className="w-full">
              <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('vacations.employee')}</th><th className="p-2 text-right">{t('vacations.unused')}</th><th className="p-2 text-right">{t('vacations.daily')}</th><th className="p-2 text-right">{t('vacations.rate')}</th><th className="p-2 text-right">{t('vacations.reserve')}</th></tr></thead>
              <tbody className="divide-y divide-slate-800/60">{reserve.lines.map(l => (
                <tr key={l.employeeId}>
                  <td className="p-2" data-label={t('vacations.employee')}>{l.name}{l.missing && <span className="ml-2 text-xs text-amber-300">{t(`vacations.missing_${l.missing}`)}</span>}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.unused')}>{l.unused ?? '—'}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.daily')}>{l.daily ?? '—'}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.rate')}>{l.rate === null ? '—' : `${l.rate} %`}</td>
                  <td className="p-2 text-right font-mono" data-label={t('vacations.reserve')}>{l.reserve === null ? '—' : money(l.reserve)}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="space-y-2 p-4">
              <p>{t('vacations.totals', { total: money(reserve.total), balance: money(reserve.balance) })}</p>
              <p className="font-semibold">{reserve.posted !== null ? t('vacations.posted', { amount: money(reserve.posted) }) : t('vacations.toPost', { amount: money(reserve.difference), entry: reserve.difference >= 0 ? 'D 6304 / K 4485' : 'D 4485 / K 6304' })}</p>
              {reserve.locked && <p className="text-amber-300">{t('vacations.locked')}</p>}
              {reserve.incomplete && <p className="text-amber-300">{t('vacations.incomplete')}</p>}
              {reserve.posted === null
                ? <button type="button" onClick={() => reserveAct('POST')} disabled={reserve.locked || reserve.incomplete || Math.round(reserve.difference * 100) === 0} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('vacations.post')}</button>
                : <button type="button" onClick={() => reserveAct('DELETE')} disabled={reserve.locked} className="rounded-lg border border-rose-700 px-4 py-2 font-semibold text-rose-200 hover:bg-rose-950 disabled:opacity-50">{t('vacations.cancelPost')}</button>}
            </div>
          </>)}
        </section>
      )}
    </div>
  );
}
