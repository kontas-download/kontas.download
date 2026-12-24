'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FileCheck2 } from '@/components/icons';
import { askConfirm } from '@/components/ConfirmHost';
import { BALANCE, FORM_SETS, INCOME, detailLines, type FormLine, type FormSet, type Precision } from '@/lib/annual-statement-forms';
import type { AnnualDraft, Check } from '@/lib/annual-statements';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';

const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 disabled:opacity-60';
const primary = 'rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50';
const secondary = 'rounded-lg border border-slate-700 px-4 py-2 font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50';
const card = 'rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200';

const GENERAL = ['managerTitle', 'managerName', 'accountantTitle', 'accountantName', 'preparedOn', 'documentNo', 'legalStatus'];
const NOTES: Record<FormSet, string[]> = {
  MB38: ['registeredOn', 'employees', 'employeesPrevious', 'branches', 'activity', 'policyChange', 'contributions', 'advanceProfit', 'guarantees', 'other'],
  MICRO: ['employees', 'commitments', 'groupCommitments', 'managerLoans', 'laterEvents', 'ownShares'],
};
const LONG = new Set(['activity', 'policyChange', 'contributions', 'advanceProfit', 'guarantees', 'other', 'commitments', 'groupCommitments', 'managerLoans', 'laterEvents', 'ownShares']);
const DATES = new Set(['registeredOn', 'preparedOn']);

interface Form { formSet: FormSet; precision: Precision; details: Record<string, string>; moves: Record<string, string> }
const formOf = (d: AnnualDraft): Form => ({ formSet: d.formSet, precision: d.precision, details: d.details, moves: d.moves });

export function AnnualStatementsClient({ companyId, years, initialYear, today }: { companyId: number; years: number[]; initialYear: number; today: string }) {
  const { t, lang } = useI18n();
  const [year, setYear] = useState(initialYear);
  const [data, setData] = useState<AnnualDraft | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [approval, setApproval] = useState({ approvedOn: today, approvalDocument: '' });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const show = useCallback((d: AnnualDraft) => { setData(d); setForm(formOf(d)); }, []);
  const load = useCallback(async () => {
    setMessage('');
    const res = await fetch(`/api/annual-statements?year=${year}`, { cache: 'no-store' }), body = await res.json().catch(() => ({}));
    if (res.ok) show(body); else setMessage(body.error || t('common.error'));
  }, [year, show, t]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function send(action: string, body: object) {
    setBusy(true); setMessage('');
    try {
      const res = await fetch('/api/annual-statements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, action, year, ...body }) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage(result.error || t('common.error')); return; }
      show(result);
    } finally { setBusy(false); }
  }

  const ready = data?.year === year ? data : null;
  const approved = Boolean(ready?.approvedOn);
  const dirty = Boolean(ready && form && JSON.stringify(form) !== JSON.stringify(formOf(ready)));
  const digits = ready?.precision === 'CENT' ? 2 : 0;
  const number = useMemo(() => new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits }), [lang, digits]);
  const amount = (v: number | undefined) => { const x = v ?? 0; return x < 0 ? `(${number.format(-x)})` : number.format(x); };
  const cents = (v: number) => new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v / 100);
  const checkText = (c: Check) => t(`annual.check_${c.code}`, c.code === 'missing' ? { field: t(`annual.field_${c.params?.field}`) } : c.params);
  const setDetail = (key: string, value: string) => setForm(f => f && ({ ...f, details: { ...f.details, [key]: value } }));
  const setMove = (key: string, line: string) => setForm(f => {
    if (!f) return f;
    const moves = { ...f.moves };
    if (line) moves[key] = line; else delete moves[key];
    return { ...f, moves };
  });

  const table = (lines: FormLine[], part: 'balance' | 'income') => ready && (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead><tr className="border-b border-slate-700 text-left text-xs text-slate-400">
          <th className="p-2">{t('annual.no')}</th><th className="p-2">{t('annual.item')}</th><th className="p-2 text-right">{ready.year}</th><th className="p-2 text-right">{ready.year - 1}</th>
        </tr></thead>
        <tbody>{lines.map(l => {
          const strong = l.sum || l.heading ? 'font-semibold text-white' : '';
          const codes = ready.accounts.filter(a => a.part === part && a.line === l.id);
          return (
            <tr key={l.id} className={`border-t border-slate-800 align-top ${strong}`}>
              <td className="p-2 whitespace-nowrap">{l.no}</td>
              <td className="p-2">{l.label.lt}{lang !== 'lt' && <span className="block text-xs font-normal text-slate-400">{l.label[lang]}</span>}{codes.length > 0 && <span className="block text-xs font-normal text-slate-500">{codes.map(a => a.account).join(', ')}</span>}</td>
              <td className="p-2 text-right font-mono whitespace-nowrap">{l.heading ? '' : amount(ready.values[l.id])}</td>
              <td className="p-2 text-right font-mono whitespace-nowrap text-slate-400">{l.heading || ready.previousFrom === 'NONE' ? '' : amount(ready.previous[l.id])}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
  const field = (key: string) => form && (
    <label key={key} className={`flex flex-col gap-1 text-slate-300 ${LONG.has(key) ? 'sm:col-span-2' : ''}`}>
      {t(`annual.field_${key}`)}
      {LONG.has(key)
        ? <textarea rows={2} maxLength={3000} disabled={approved} value={form.details[key] || ''} onChange={e => setDetail(key, e.target.value)} className={input} />
        : <input type={DATES.has(key) ? 'date' : 'text'} inputMode={key.startsWith('employees') ? 'decimal' : undefined} maxLength={200} disabled={approved} value={form.details[key] || ''} onChange={e => setDetail(key, e.target.value)} className={input} />}
      {key === 'contributions' && !!ready?.hints.contributionsDue && <span className="text-xs text-slate-400">{t('annual.hintContributions', { amount: cents(ready.hints.contributionsDue * 100) })}</span>}
      {key === 'advanceProfit' && !!ready?.hints.advanceProfit && <span className="text-xs text-slate-400">{t('annual.hintAdvance', { amount: cents(ready.hints.advanceProfit * 100) })}</span>}
    </label>
  );
  const errors = ready?.checks.filter(c => c.level === 'error') ?? [], warnings = ready?.checks.filter(c => c.level === 'warning') ?? [];

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><FileCheck2 className="w-6 h-6 shrink-0 text-emerald-400" aria-hidden />{t('annual.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('annual.intro')}</p>
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}

      <section className={`${card} flex flex-wrap items-end gap-3 p-4`}>
        <label className="flex flex-col gap-1 text-slate-300">{t('annual.year')}<select value={year} onChange={async e => { const next = Number(e.target.value); if (!dirty || await askConfirm(t('annual.confirmLeave'))) setYear(next); }} className={input}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>
        {ready && form && <>
          <label className="flex flex-col gap-1 text-slate-300">{t('annual.formSet')}<select value={form.formSet} disabled={approved} onChange={e => setForm({ ...form, formSet: e.target.value as FormSet })} className={`${input} max-w-full`}>{FORM_SETS.map(s => <option key={s} value={s}>{t(`annual.set_${s}`)}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-slate-300">{t('annual.precision')}<select value={form.precision} disabled={approved} onChange={e => setForm({ ...form, precision: e.target.value as Precision })} className={input}><option value="EUR">{t('annual.precision_EUR')}</option><option value="CENT">{t('annual.precision_CENT')}</option></select></label>
          {!approved && <button type="button" disabled={busy} onClick={() => send('save', form)} className={primary}>{t('annual.save')}</button>}
          <a href={`/api/annual-statements/pdf?year=${year}`} target="_blank" rel="noreferrer" className={secondary}>{t(approved ? 'annual.pdf' : 'annual.pdfDraft')}</a>
          {dirty && <p className="w-full text-amber-200">{t('annual.unsaved')}</p>}
          <p className="w-full text-slate-400">{ready.due ? t('annual.due', { date: ready.due }) : t('annual.dueAfterApproval')}</p>
        </>}
      </section>

      {ready && form && <>
        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold text-white">{t('annual.checks')}</h2>
          {errors.length + warnings.length === 0 && <p className="text-emerald-300">{t('annual.noIssues')}</p>}
          <ul className="list-disc space-y-1 pl-5">
            {errors.map((c, i) => <li key={`e${i}`} className="text-rose-300">{checkText(c)}</li>)}
            {warnings.map((c, i) => <li key={`w${i}`} className="text-amber-200">{checkText(c)}</li>)}
          </ul>
          {ready.checks.some(c => c.code === 'taxNotPosted' || c.code === 'notLocked') && <Link href="/year-close" className="font-semibold text-emerald-300">{t('annual.toYearClose')}</Link>}
        </section>

        <section className={`${card} p-4`}><h2 className="mb-2 font-semibold text-white">{t('annual.balance')}</h2>{table(BALANCE[ready.formSet], 'balance')}</section>
        <section className={`${card} p-4`}><h2 className="mb-2 font-semibold text-white">{t('annual.income')}</h2>{table(INCOME[ready.formSet], 'income')}</section>

        <details className={`${card} p-4`}>
          <summary className="cursor-pointer font-semibold text-white">{t('annual.accounts')}</summary>
          <p className="my-2 max-w-3xl text-slate-400">{t('annual.accountsHint')}</p>
          <div className="overflow-x-auto"><table className="w-full">
            <thead><tr className="text-left text-xs text-slate-400"><th className="p-2">{t('annual.account')}</th><th className="p-2 text-right">{t('annual.debit')}</th><th className="p-2 text-right">{t('annual.credit')}</th><th className="p-2">{t('annual.line')}</th></tr></thead>
            <tbody>{ready.accounts.map(a => {
              const lines = detailLines(form.formSet, a.part);
              return (
                <tr key={a.key} className="border-t border-slate-800">
                  <td className="p-2">{a.account} {a.name}</td>
                  <td className="p-2 text-right font-mono">{a.cents > 0 ? cents(a.cents) : ''}</td>
                  <td className="p-2 text-right font-mono">{a.cents < 0 ? cents(-a.cents) : ''}</td>
                  <td className="p-2"><select aria-label={`${t('annual.line')}: ${a.account}`} disabled={approved} value={form.moves[a.key] ?? ''} onChange={e => setMove(a.key, e.target.value)} className={`${input} w-64 max-w-full`}>
                    <option value="">{a.line && !a.moved ? t('annual.auto', { line: lines.find(l => l.id === a.line)?.label[lang] ?? '' }) : t('annual.autoPlain')}</option>
                    {lines.map(l => <option key={l.id} value={l.id}>{l.id} {l.label[lang]}</option>)}
                  </select></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </details>

        <section className={`${card} space-y-4 p-4`}>
          <h2 className="font-semibold text-white">{t('annual.signers')}</h2>
          <div className="grid gap-3 sm:grid-cols-2">{GENERAL.map(field)}</div>
          <h2 className="font-semibold text-white">{t(`annual.notes_${form.formSet}`)}</h2>
          <p className="max-w-3xl text-slate-400">{t('annual.notesHint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">{NOTES[form.formSet].map(field)}</div>
          {!approved && <button type="button" disabled={busy} onClick={() => send('save', form)} className={primary}>{t('annual.save')}</button>}
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold text-white">{t('annual.approval')}</h2>
          {approved ? <>
            <p>{t('annual.approvedOn', { date: ready.approvedOn!, document: ready.approvalDocument || '—' })}</p>
            <button type="button" disabled={busy} onClick={async () => { if (await askConfirm(t('annual.confirmReopen'))) await send('reopen', {}); }} className={secondary}>{t('annual.reopen')}</button>
          </> : <>
            <p className="max-w-3xl text-slate-400">{t('annual.approvalHint')}</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-slate-300">{t('annual.approvedDate')}<input type="date" value={approval.approvedOn} max={today} onChange={e => setApproval({ ...approval, approvedOn: e.target.value })} className={input} /></label>
              <label className="flex flex-col gap-1 text-slate-300">{t('annual.approvalDocument')}<input value={approval.approvalDocument} maxLength={100} placeholder={t('annual.approvalExample')} onChange={e => setApproval({ ...approval, approvalDocument: e.target.value })} className={`${input} w-72 max-w-full`} /></label>
              <button type="button" disabled={busy || dirty || errors.length > 0} onClick={() => send('approve', approval)} className={primary}>{t('annual.approve')}</button>
            </div>
          </>}
          <p className="max-w-3xl text-slate-400">{t('annual.filing')} <a href="https://www.registrucentras.lt" target="_blank" rel="noreferrer" className="text-sky-300 underline">registrucentras.lt</a></p>
        </section>
      </>}
    </div>
  );
}
