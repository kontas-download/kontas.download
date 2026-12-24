'use client';
import { Fragment, useCallback, useEffect, useState, type InputHTMLAttributes } from 'react';
import Link from 'next/link';
import { FileCheck2 } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { FilingPanel } from '@/components/FilingPanel';
import { formatMoney } from '@/lib/i18n/translate';
import { CONTRACT_TYPES, LABOUR_CODE_GROUNDS } from '@/lib/sodra-forms';
import type { PersonNotice, SamDraft, SodraEmployee, SodraFile, SodraIssue, SodraSettings } from '@/lib/sodra';

interface State { settings: SodraSettings; sam: SamDraft; employees: SodraEmployee[] }
type Form = Record<string, string | boolean>;
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100';
const primary = 'rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50';
const card = 'rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200';
const NAMED = ['54', '55', '56', '57', '58', '59', '60'];

function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return <label className="flex flex-col gap-1 text-slate-300">{label}<input className={input} {...props} /></label>;
}

function save(file: SodraFile) {
  const url = URL.createObjectURL(new Blob([file.content], { type: 'application/xml' }));
  const a = document.createElement('a');
  a.href = url; a.download = file.name; a.click();
  URL.revokeObjectURL(url);
}

export function SodraClient({ companyId, today }: { companyId: number; today: string }) {
  const { t, lang } = useI18n();
  // SAM is filed for the previous month.
  const [month, setMonth] = useState(() => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7));
  const [state, setState] = useState<State | null>(null);
  const [settings, setSettings] = useState<Form>({});
  const [form, setForm] = useState<Form | null>(null);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    const res = await fetch(`/api/sodra?month=${month}`, { cache: 'no-store' }), body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return; }
    setState(body);
    setSettings(s => Object.keys(s).length ? s : { insurerCode: body.settings.insurerCode ?? '', managerName: body.settings.managerName ?? '', preparer: body.settings.preparer ?? '' });
  }, [month, t]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function send(action: string, body: object) {
    setMessage(''); setSaved(false);
    const res = await fetch('/api/sodra', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, action, ...body }) });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(result.error || t('common.error')); return false; }
    await load();
    return true;
  }

  function edit(e: SodraEmployee) {
    const d = e.details, ground = d.endLaw === 'K99' ? 'OTHER' : d.endLaw ? [d.endArticle, d.endPart, d.endPoint].map(x => x ?? '').join('.') : '';
    setMessage('');
    setForm({ ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v === null ? '' : String(v)])), employeeId: String(e.id), foreigner: d.foreigner === 1, endGround: ground });
  }
  const groundText = (value: string) => {
    const [article, part, point] = value.split('.');
    const parts = [t('sodra.groundLabel', { article }), part && part !== '-' && t('sodra.groundPart', { part }), point && t('sodra.groundPoint', { point })].filter(Boolean).join(' ');
    return NAMED.includes(article) ? `${parts} – ${t(`sodra.g${article}`)}` : parts;
  };
  const field = (key: string, extra: InputHTMLAttributes<HTMLInputElement> = {}) => form && <Field label={t(`sodra.${key}`)} value={String(form[key] ?? '')} onChange={e => setForm({ ...form, [key]: e.target.value })} {...extra} />;
  const setting = (key: string, extra: InputHTMLAttributes<HTMLInputElement> = {}) => <Field label={t(`sodra.${key}`)} value={String(settings[key] ?? '')} onChange={e => { setSaved(false); setSettings({ ...settings, [key]: e.target.value }); }} {...extra} />;
  const issues = (list: SodraIssue[]) => list.length > 0 && (
    <ul className="space-y-1 text-xs">{list.map((i, n) => <li key={n} className={i.level === 'error' ? 'text-rose-300' : 'text-amber-300'}>{t(`sodra.issue_${i.code}`, i.params)}</li>)}</ul>
  );
  const file = (f: SodraFile | null) => f && <button type="button" onClick={() => save(f)} className={primary}>{t('sodra.download', { name: f.name })}</button>;
  const notice = (code: string, employeeId: number, date: string | null, label: string, n: PersonNotice | null) => (
    <div className="space-y-2">
      <p className="text-slate-300">{t(label)}: <span className="font-mono">{date ?? t('sodra.noDate')}</span>{n && <span className="block text-xs text-slate-400">{code}: {t('sodra.due', { date: n.due })}</span>}</p>
      {n && issues(n.issues)}
      {n && file(n.file)}
      {n?.file && date && <FilingPanel key={date} companyId={companyId} code={code} periodEnd={date} employeeId={employeeId} />}
    </div>
  );
  const sam = state?.sam;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><FileCheck2 className="w-6 h-6 text-emerald-400" aria-hidden />{t('sodra.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('sodra.intro')} <a href="https://draudejai.sodra.lt" target="_blank" rel="noreferrer" className="font-semibold text-emerald-300">{t('sodra.openEdas')}</a></p>
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}

      <section className={`${card} space-y-3 p-4`}>
        <h2 className="font-semibold text-white">{t('sodra.settings')}</h2>
        <div className="grid items-end gap-3 md:grid-cols-3">
          {setting('managerName', { maxLength: 68 })}
          {setting('preparer', { maxLength: 68 })}
          {setting('insurerCode', { inputMode: 'numeric', maxLength: 7 })}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" disabled={!state} onClick={async () => setSaved(await send('saveSettings', settings))} className={primary}>{t('sodra.save')}</button>
          {saved && <span role="status" className="text-emerald-300">{t('sodra.saved')}</span>}
        </div>
      </section>

      <section className={`${card} space-y-3 p-4`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-semibold text-white">{t('sodra.sam')}</h2>
          <Field label={t('sodra.month')} type="month" value={month} onChange={e => setMonth(e.target.value)} />
        </div>
        {sam && issues(sam.issues)}
        {!!sam?.rows.length && <div className="overflow-x-auto"><table className="w-full">
          <thead className="text-slate-400"><tr><th className="p-2 text-left">{t('sodra.person')}</th><th className="p-2 text-right">{t('sodra.income')}</th><th className="p-2 text-right">{t('sodra.rate')}</th><th className="p-2 text-right">{t('sodra.payment')}</th></tr></thead>
          <tbody>{sam.rows.map(r => <tr key={r.employeeId} className="border-t border-slate-800"><td className="p-2">{r.name}</td><td className="p-2 text-right font-mono">{formatMoney(lang, r.income)}</td><td className="p-2 text-right font-mono">{r.rate.toFixed(2)} %</td><td className="p-2 text-right font-mono">{formatMoney(lang, r.payment)}</td></tr>)}</tbody>
          <tfoot><tr className="border-t border-slate-700 font-semibold"><td className="p-2">{t('sodra.total')}</td><td className="p-2 text-right font-mono">{formatMoney(lang, sam.totals.income)}</td><td /><td className="p-2 text-right font-mono">{formatMoney(lang, sam.totals.payment)}</td></tr></tfoot>
        </table></div>}
        {sam && file(sam.file)}
        {sam?.file && <FilingPanel key={`${sam.year}-${sam.month}`} companyId={companyId} code="SAM" periodEnd={new Date(Date.UTC(sam.year, sam.month, 0)).toISOString().slice(0, 10)} />}
      </section>

      <section className={card}>
        <h2 className="p-4 font-semibold text-white">{t('sodra.notices')}</h2>
        {state?.employees.length === 0 && <p className="px-4 pb-4 text-slate-400">{t('sodra.noEmployees')}</p>}
        {state?.employees.map(e => <Fragment key={e.id}>
          <div className="grid gap-4 border-t border-slate-800 p-4 md:grid-cols-[1fr_2fr_2fr]">
            <div className="space-y-2">
              <p className="font-semibold text-white">{e.name}</p>
              <button type="button" onClick={() => edit(e)} className="block font-semibold text-emerald-300">{t('sodra.edit')}</button>
              <Link href={`/employees/${e.id}`} className="block text-slate-400 hover:text-slate-200">{t('sodra.card')}</Link>
            </div>
            {notice('1-SD', e.id, e.startDate, 'sodra.start', e.start)}
            {notice('2-SD', e.id, e.endDate, 'sodra.end', e.end)}
          </div>
          {form?.employeeId === String(e.id) && (
            <div className="space-y-4 border-t border-slate-800 bg-slate-950/40 p-4">
              <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {field('firstName')}{field('lastName')}
                {field('professionCode', { inputMode: 'numeric', maxLength: 4, title: t('sodra.professionHint') })}
                <label className="flex flex-col gap-1 text-slate-300">{t('sodra.contractCode')}<select value={String(form.contractCode)} onChange={x => setForm({ ...form, contractCode: x.target.value })} className={input}>{Object.entries(CONTRACT_TYPES).sort(([a], [b]) => a.localeCompare(b)).map(([code, name]) => <option key={code} value={code}>{code} – {name}</option>)}</select></label>
                {field('insuranceSeries', { maxLength: 2 })}{field('insuranceNumber', { inputMode: 'numeric', maxLength: 7 })}
                <label className="flex items-center gap-2 py-2"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={Boolean(form.foreigner)} onChange={x => setForm({ ...form, foreigner: x.target.checked })} />{t('sodra.foreigner')}</label>
              </div>
              <p className="text-xs text-slate-400">{t('sodra.professionHint')}</p>
              {form.foreigner && <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">{field('birthDate', { type: 'date' })}{field('foreignCode', { inputMode: 'numeric', maxLength: 11 })}</div>}
              <h3 className="font-semibold text-white">{t('sodra.dismissal')}</h3>
              <div className="grid items-end gap-3 sm:grid-cols-2">
                <label className="flex min-w-0 flex-col gap-1 text-slate-300">{t('sodra.ground')}<select value={String(form.endGround)} onChange={x => setForm({ ...form, endGround: x.target.value })} className={input}>
                  <option value="">{t('sodra.groundNone')}</option>
                  {LABOUR_CODE_GROUNDS.map(g => <option key={g} value={g}>{groundText(g)}</option>)}
                  <option value="OTHER">{t('sodra.groundOther')}</option>
                </select></label>
                {field('endMonths', { inputMode: 'decimal', maxLength: 5 })}
              </div>
              {form.endGround === 'OTHER' && <div className="grid items-end gap-3 sm:grid-cols-4">{field('endLawName', { maxLength: 58 })}{field('endArticle', { maxLength: 5 })}{field('endPart', { maxLength: 2 })}{field('endPoint', { maxLength: 2 })}</div>}
              <div className="flex gap-2">
                <button type="button" onClick={async () => { if (await send('saveEmployee', form)) setForm(null); }} className={primary}>{t('sodra.save')}</button>
                <button type="button" onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-slate-300 hover:bg-slate-800">{t('sodra.cancel')}</button>
              </div>
            </div>
          )}
        </Fragment>)}
      </section>
    </div>
  );
}
