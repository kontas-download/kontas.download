'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { useCallback, useEffect, useState, type InputHTMLAttributes } from 'react';
import { MapPin } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';

interface Account { code: string; name: string }
interface Choices { employees: { id: number; name: string; active: number }[]; personAccounts: Account[]; expenseAccounts: Account[]; defaultExpenseAccount: string | null }
interface Row { id: number; personName: string; country: string; destination: string | null; orderNo: string | null; dateFrom: string; dateTo: string; perDiem: number; reportDate: string | null; posted: boolean }
interface Trip { id: number; employeeId: number | null; personName: string; personAccount: string | null; country: string; destination: string | null; purpose: string | null; orderNo: string | null; dateFrom: string; dateTo: string; dailyRate: number; shortDays: number; perDiem: number; perDiemManual: boolean; expenseAccount: string | null; reportDate: string | null; note: string | null }
interface PurchaseLine { id: number; doc: string; date: string; clientName: string | null; sumWithVat: number; paidBy: string | null }
interface BankLine { id: number; date: string; clientName: string | null; sum: number; notes: string | null }
interface Report { trip: Trip; proposal: { days: number; shortDays: number; perDiem: number; domesticOneDay: boolean }; purchases: PurchaseLine[]; bank: BankLine[]; advances: number; expenses: number; companyPaid: number; perDiem: number; balance: number; warnings: string[]; candidates: { purchases: PurchaseLine[]; bank: BankLine[] }; posted: { date: string; debitAccount: string; creditAccount: string; amount: number } | null; locked: boolean; lockedThrough: string | null }
const empty = { id: '', employeeId: '', personName: '', personAccount: '', country: 'LT', destination: '', purpose: '', orderNo: '', dateFrom: '', dateTo: '', dailyRate: '', shortDays: '0', perDiem: '', note: '' };
type Form = typeof empty;

export function TripsClient({ companyId, today }: { companyId: number; today: string }) {
  const { t, lang } = useI18n();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [rows, setRows] = useState<Row[]>([]);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [post, setPost] = useState({ reportDate: today, expenseAccount: '', personAccount: '' });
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
  const loadRows = useCallback(async () => { const b = await call(`/api/business-trips?year=${year}`); if (b) setRows(b); }, [call, year]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the trips of the year
  useEffect(() => { void loadRows(); }, [loadRows]);
  useEffect(() => { void (async () => { const res = await fetch('/api/business-trips?choices=1', { cache: 'no-store' }); if (res.ok) setChoices(await res.json()); })(); }, []);

  // The per diem the form would give, calculated by the server (business-trips.ts perDiemProposal).
  const [preview, setPreview] = useState<{ days: number; shortDays: number; perDiem: number; domesticOneDay: boolean; shortShare: number } | null>(null);
  const previewKey = form && form.dateFrom && form.dateTo && form.dateTo >= form.dateFrom ? new URLSearchParams({ preview: '1', country: form.country, dateFrom: form.dateFrom, dateTo: form.dateTo, dailyRate: form.dailyRate, shortDays: form.shortDays }).toString() : '';
  useEffect(() => {
    if (!previewKey) return;
    void (async () => { const res = await fetch(`/api/business-trips?${previewKey}`, { cache: 'no-store' }); setPreview(res.ok ? await res.json() : null); })();
  }, [previewKey]);

  function showReport(r: Report) {
    setReport(r);
    setPost({ reportDate: r.trip.reportDate || (r.trip.dateTo > today ? r.trip.dateTo : today), expenseAccount: r.trip.expenseAccount || choices?.defaultExpenseAccount || '', personAccount: r.trip.personAccount || '' });
  }
  async function open(id: number) { const b = await call(`/api/business-trips?id=${id}`); if (b) { setForm(null); showReport(b); } }
  function edit(trip: Trip) {
    setForm({ id: String(trip.id), employeeId: trip.employeeId ? String(trip.employeeId) : '', personName: trip.personName, personAccount: trip.personAccount || '', country: trip.country, destination: trip.destination || '', purpose: trip.purpose || '', orderNo: trip.orderNo || '',
      dateFrom: trip.dateFrom, dateTo: trip.dateTo, dailyRate: String(trip.dailyRate), shortDays: String(trip.shortDays), perDiem: trip.perDiemManual ? String(trip.perDiem) : '', note: trip.note || '' });
  }
  async function save() {
    if (!form) return;
    const b = await call('/api/business-trips', json(form.id ? 'PUT' : 'POST', form));
    if (b) { setForm(null); showReport(b); await loadRows(); }
  }
  async function remove(r: Row) {
    if (!await askConfirm(t('trips.confirmDelete', { name: r.personName, from: r.dateFrom }))) return;
    if (await call(`/api/business-trips?id=${r.id}`, { method: 'DELETE' })) { if (report?.trip.id === r.id) setReport(null); await loadRows(); }
  }
  async function link(sourceType: 'PURCHASE' | 'BANK', sourceId: number, linked: boolean) {
    if (!report) return;
    const b = await call('/api/business-trips/link', json('POST', { tripId: report.trip.id, sourceType, sourceId, linked }));
    if (b) showReport(b);
  }
  async function postReport(method: 'POST' | 'DELETE') {
    if (!report) return;
    if (!await askConfirm(method === 'POST' ? t('trips.confirmPost', { amount: money(report.perDiem) }) : t('trips.confirmCancel'))) return;
    const b = method === 'POST' ? await call('/api/business-trips/report', json('POST', { id: report.trip.id, ...post })) : await call(`/api/business-trips/report?id=${report.trip.id}`, { method: 'DELETE' });
    if (b) { showReport(b); await loadRows(); }
  }

  const accountOptions = (list: Account[]) => list.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>);
  const field = (key: keyof Form, label: string, extra: InputHTMLAttributes<HTMLInputElement> = {}) => form && (
    <label className="flex flex-col gap-1">{label}<input value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} className={input} {...extra} /></label>
  );
  const balanceText = (b: number) => Math.round(b * 100) === 0 ? t('trips.settled') : b > 0 ? t('trips.toReturn', { amount: money(b) }) : t('trips.toPay', { amount: money(-b) });

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><MapPin className="w-6 h-6 text-emerald-400" aria-hidden />{t('trips.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('trips.intro')}</p>
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}

      <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 p-4">
          <label className="flex items-center gap-2 text-slate-300">{t('trips.year')}<input type="number" value={year} onChange={e => setYear(Number(e.target.value))} className={`${input} w-24`} /></label>
          <button type="button" onClick={() => { setReport(null); setForm({ ...empty }); }} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500">{t('trips.new')}</button>
          <ExcelButton file={`komandiruotes_${year}`} disabled={!rows.length} className="ml-auto self-center" sheets={() => [{ name: String(year), rows: rows.map(r => ({ ...r, destination: [r.destination, r.country].filter(Boolean).join(', '), status: t(r.posted ? 'trips.statusPosted' : 'trips.statusDraft') })),
            columns: [{ header: t('trips.person'), key: 'personName' }, { header: t('trips.from'), key: 'dateFrom' }, { header: t('trips.to'), key: 'dateTo' }, { header: t('trips.destination'), key: 'destination' }, { header: t('trips.orderNo'), key: 'orderNo' }, { header: t('trips.perDiem'), key: 'perDiem', money: true }, { header: t('trips.excelStatus'), key: 'status' }] }]} />
        </div>
        {rows.length === 0 ? <p className="p-4 text-slate-400">{t('trips.none')}</p> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('trips.person')}</th><th className="p-2 text-left">{t('trips.period')}</th><th className="p-2 text-left">{t('trips.destination')}</th><th className="p-2 text-left">{t('trips.orderNo')}</th><th className="p-2 text-right">{t('trips.perDiem')}</th><th className="p-2 text-left" /><th /></tr></thead>
            <tbody className="divide-y divide-slate-800/60">{rows.map(r => (
              <tr key={r.id} className={report?.trip.id === r.id ? 'bg-slate-800/40' : ''}>
                <td className="p-2" data-label={t('trips.person')}>{r.personName}</td>
                <td className="p-2 font-mono text-xs" data-label={t('trips.period')}>{r.dateFrom} – {r.dateTo}</td>
                <td className="p-2" data-label={t('trips.destination')}>{[r.destination, r.country].filter(Boolean).join(', ')}</td>
                <td className="p-2" data-label={t('trips.orderNo')}>{r.orderNo || '—'}</td>
                <td className="p-2 text-right font-mono" data-label={t('trips.perDiem')}>{money(r.perDiem)}</td>
                <td className="p-2 text-xs"><span className={r.posted ? 'text-emerald-300' : 'text-slate-400'}>{r.posted ? t('trips.statusPosted') : t('trips.statusDraft')}</span></td>
                <td className="p-2 text-right whitespace-nowrap"><button type="button" onClick={() => open(r.id)} className="px-2 font-semibold text-emerald-300">{t('trips.open')}</button>{!r.posted && <button type="button" onClick={() => remove(r)} className="px-2 text-rose-300">{t('trips.delete')}</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {form && choices && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300 space-y-3">
          <h2 className="font-semibold text-white">{form.id ? form.personName : t('trips.new')}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">{t('trips.employee')}<select value={form.employeeId} onChange={e => setForm({ ...form, employeeId: e.target.value })} className={input}><option value="">{t('trips.otherPerson')}</option>{choices.employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
            {!form.employeeId && field('personName', t('trips.personName'))}
            <label className="flex flex-col gap-1">{t('trips.personAccount')}<select value={form.personAccount} onChange={e => setForm({ ...form, personAccount: e.target.value })} className={input}><option value="">{t('trips.auto')}</option>{accountOptions(choices.personAccounts)}</select></label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {field('country', t('trips.country'), { maxLength: 2, className: `${input} w-20 uppercase` })}
            {field('destination', t('trips.destination'))}
            {field('orderNo', t('trips.orderNo'), { className: `${input} w-32` })}
            {field('dateFrom', t('trips.from'), { type: 'date' })}
            {field('dateTo', t('trips.to'), { type: 'date' })}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {field('purpose', t('trips.purpose'), { className: `${input} w-96 max-w-full` })}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {field('dailyRate', t('trips.dailyRate'), { inputMode: 'decimal', className: `${input} w-32 text-right` })}
            <label className="flex flex-col gap-1">{t('trips.shortDays')}<select value={form.shortDays} onChange={e => setForm({ ...form, shortDays: e.target.value })} className={input}>{['0', '1', '2'].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
            {field('perDiem', t('trips.perDiemManual'), { inputMode: 'decimal', className: `${input} w-32 text-right`, placeholder: preview && previewKey ? String(preview.perDiem) : '' })}
          </div>
          {preview && previewKey && <p className="text-xs text-slate-200">{preview.domesticOneDay ? <span className="text-amber-300">{t('trips.domesticOneDay')}</span> : t('trips.proposal', { days: preview.days, rate: form.dailyRate || '0', short: preview.shortDays ? t('trips.proposalShort', { n: preview.shortDays, share: preview.shortShare }) : '', amount: money(preview.perDiem) })}</p>}
          <p className="max-w-3xl text-xs text-slate-400">{t('trips.rateHint')}</p>
          {field('note', t('trips.note'), { className: `${input} w-96 max-w-full` })}
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={!form.dateFrom || !form.dateTo || (!form.employeeId && !form.personName.trim())} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('trips.save')}</button>
            <button type="button" onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-slate-300 hover:bg-slate-800">{t('trips.cancel')}</button>
          </div>
        </section>
      )}

      {report && !form && choices && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 p-4">
            <div>
              <h2 className="font-semibold text-white">{t('trips.report')}: {report.trip.personName}</h2>
              <p className="text-xs text-slate-400">{[report.trip.destination, report.trip.country].filter(Boolean).join(', ')} · {report.trip.dateFrom} – {report.trip.dateTo}{report.trip.orderNo && ` · ${t('trips.orderNo')} ${report.trip.orderNo}`}{report.trip.purpose && ` · ${report.trip.purpose}`}</p>
            </div>
            {!report.posted && <button type="button" onClick={() => edit(report.trip)} className="px-2 font-semibold text-emerald-300">{t('trips.edit')}</button>}
          </div>
          <div className="grid gap-3 p-4 sm:grid-cols-4">
            <p>{t('trips.advances')}<br /><span className="font-mono text-base">{money(report.advances)}</span></p>
            <p>{t('trips.expenses')}<br /><span className="font-mono text-base">{money(report.expenses)}</span></p>
            <p>{t('trips.perDiem')}<br /><span className="font-mono text-base">{money(report.perDiem)}</span></p>
            <p className="font-semibold">{balanceText(report.balance)}</p>
          </div>
          {report.companyPaid > 0 && <p className="px-4 text-xs text-slate-400">{t('trips.companyPaid')}: {money(report.companyPaid)}</p>}
          {report.warnings.map(w => <p key={w} className="px-4 pt-2 text-xs text-amber-300">{t(`trips.warn_${w}`)}</p>)}

          <div className="space-y-4 p-4">
            <DocTable title={t('trips.linkedBank')} rows={report.bank.map(b => ({ key: `b${b.id}`, date: b.date, doc: b.notes || '', party: b.clientName || '', sum: -b.sum, action: () => link('BANK', b.id, false) }))} actionLabel={t('trips.unlink')} disabled={Boolean(report.posted)} t={t} money={money} />
            <DocTable title={t('trips.linkedPurchases')} rows={report.purchases.map(p => ({ key: `p${p.id}`, date: p.date, doc: p.doc + (p.paidBy === 'PERSON' ? '' : ` (${t('trips.paidByCompany')})`), party: p.clientName || '', sum: p.sumWithVat, action: () => link('PURCHASE', p.id, false) }))} actionLabel={t('trips.unlink')} disabled={Boolean(report.posted)} t={t} money={money} />
            {!report.posted && (report.candidates.bank.length + report.candidates.purchases.length === 0
              ? <p className="text-xs text-slate-400">{t('trips.candidates')}: {t('trips.noCandidates')}</p>
              : <DocTable title={t('trips.candidates')} rows={[
                ...report.candidates.bank.map(b => ({ key: `cb${b.id}`, date: b.date, doc: b.notes || '', party: b.clientName || '', sum: -b.sum, action: () => link('BANK', b.id, true) })),
                ...report.candidates.purchases.map(p => ({ key: `cp${p.id}`, date: p.date, doc: p.doc, party: p.clientName || '', sum: p.sumWithVat, action: () => link('PURCHASE', p.id, true) })),
              ]} actionLabel={t('trips.link')} disabled={false} t={t} money={money} />)}
          </div>

          <div className="space-y-2 border-t border-slate-800 p-4">
            {report.posted ? (<>
              <p className="font-semibold">{t('trips.postedOn', { date: report.posted.date, debit: report.posted.debitAccount, credit: report.posted.creditAccount, amount: money(report.posted.amount) })}</p>
              {report.locked && <p className="text-amber-300">{t('trips.locked')}</p>}
              <button type="button" onClick={() => postReport('DELETE')} disabled={report.locked} className="rounded-lg border border-rose-700 px-4 py-2 font-semibold text-rose-200 hover:bg-rose-950 disabled:opacity-50">{t('trips.cancelPost')}</button>
            </>) : (<>
              <div className="flex flex-wrap items-end gap-3 text-slate-300">
                <label className="flex flex-col gap-1">{t('trips.reportDate')}<input type="date" value={post.reportDate} onChange={e => setPost({ ...post, reportDate: e.target.value })} className={input} /></label>
                <label className="flex flex-col gap-1">{t('trips.expenseAccount')}<select value={post.expenseAccount} onChange={e => setPost({ ...post, expenseAccount: e.target.value })} className={input}><option value="" />{accountOptions(choices.expenseAccounts)}</select></label>
                <label className="flex flex-col gap-1">{t('trips.personAccount')}<select value={post.personAccount} onChange={e => setPost({ ...post, personAccount: e.target.value })} className={input}><option value="" />{accountOptions(choices.personAccounts)}</select></label>
              </div>
              {post.expenseAccount && post.personAccount && <p>{t('trips.entry', { debit: post.expenseAccount, credit: post.personAccount, amount: money(report.perDiem) })}</p>}
              <p className="max-w-3xl text-xs text-slate-400">{t('trips.postHint')}</p>
              <button type="button" onClick={() => postReport('POST')} disabled={!post.expenseAccount || !post.personAccount || !post.reportDate || Math.round(report.perDiem * 100) <= 0} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('trips.post')}</button>
            </>)}
          </div>
        </section>
      )}
    </div>
  );
}

function DocTable({ title, rows, actionLabel, disabled, t, money }: { title: string; rows: { key: string; date: string; doc: string; party: string; sum: number; action: () => void }[]; actionLabel: string; disabled: boolean; t: (k: string) => string; money: (n: number) => string }) {
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</h3>
      {rows.length === 0 ? <p className="text-xs text-slate-500">—</p> : (
        <div className="overflow-x-auto"><table className="w-full">
          <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('trips.date')}</th><th className="p-2 text-left">{t('trips.doc')}</th><th className="p-2 text-left">{t('trips.party')}</th><th className="p-2 text-right">{t('trips.sum')}</th><th /></tr></thead>
          <tbody className="divide-y divide-slate-800/60">{rows.map(r => (
            <tr key={r.key}>
              <td className="p-2 font-mono text-xs" data-label={t('trips.date')}>{r.date}</td>
              <td className="p-2" data-label={t('trips.doc')}>{r.doc}</td>
              <td className="p-2" data-label={t('trips.party')}>{r.party}</td>
              <td className="p-2 text-right font-mono" data-label={t('trips.sum')}>{money(r.sum)}</td>
              <td className="p-2 text-right">{!disabled && <button type="button" onClick={r.action} className="px-2 text-emerald-300">{actionLabel}</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}
