'use client';
import { ShoppingCart } from '@/components/icons';
import { formatMoney } from '@/lib/i18n/translate';
import { useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';
import { askConfirm } from '@/components/ConfirmHost';
import { PaymentProofButton } from '@/components/PaymentProofButton';

import type { FundPurchase as Row } from '@/lib/person-fund';

interface Data { people: { name: string; owed: number; account: string | null; balance: number | null }[]; purchases: Row[]; accounts: { code: string; name: string }[] }

// Purchases paid from a person's own funds that the company has not repaid yet, grouped by person, with "mark as reimbursed".
export function ReimbursementsClient({ initial, today }: { initial: Data; today: string }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState(initial);
  const [dates, setDates] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const money = (n: number) => n.toLocaleString(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  async function mark(row: Row) {
    const date = dates[row.id] || today;
    if (!await askConfirm(t('docs.reimbConfirm', { doc: `${row.series || ''}${row.number}`, name: row.paidByName, date }))) return;
    setBusyId(row.id); setMessage('');
    try {
      const res = await fetch(`/api/purchases/${row.id}/reimburse`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage(body.error || t('common.error')); return; }
      const fresh = await fetch('/api/purchases/unreimbursed', { cache: 'no-store' });
      if (fresh.ok) setData(await fresh.json());
    } finally { setBusyId(null); }
  }

  async function reload() {
    const fresh = await fetch('/api/purchases/unreimbursed', { cache: 'no-store' });
    if (fresh.ok) setData(await fresh.json());
  }

  async function post(person: string, account: string, ids: number[]) {
    if (!await askConfirm(t('docs.reimbPostConfirm', { count: ids.length, account, name: person }))) return;
    setBusyId(-1); setMessage('');
    try {
      const res = await fetch('/api/purchases/unreimbursed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person, account, ids }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage(body.error || t('common.error')); return; }
      setData(body);
    } finally { setBusyId(null); }
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><ShoppingCart className="w-6 h-6 mt-0.5 shrink-0 sm:mt-0 text-emerald-400" aria-hidden />{t('docs.reimbTitle')}</h1>
          <p className="text-sm text-slate-400 max-w-3xl">{t('docs.reimbIntro')}</p>
        </div>
        <Link href="/purchases" className="text-sm font-semibold text-emerald-300 underline">{t('docs.reimbBack')}</Link>
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}
      {data.people.length === 0 && <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center text-sm text-slate-400">{t('docs.reimbNone')}</p>}
      <datalist id="person-accounts">{data.accounts.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
      {data.people.map(person => { const account = chosen[person.name] ?? person.account ?? ''; const open = data.purchases.filter(p => p.paidByName === person.name && !p.personAccount); const ready = open.filter(p => !p.bankDate); return (
        <section key={person.name} className="rounded-xl border border-slate-800 bg-slate-900" aria-label={person.name}>
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 p-4">
            <h2 className="font-bold text-white">{person.name}</h2>
            <span className="text-sm text-slate-300">{t('docs.reimbOwed')}: <strong className="font-mono text-rose-300">{formatMoney(lang, person.owed)}</strong>{(() => { const n = data.purchases.filter(p => p.paidByName === person.name && !p.hasProof).length; return n > 0 && <span className="ml-3 text-xs text-amber-300">{t('docs.proofMissingCount', { count: n })}</span>; })()}</span>
          </header>
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 p-4 text-sm text-slate-300">
            <label>{t('docs.reimbAccount')}
              <input list="person-accounts" value={account} onChange={e => setChosen(c => ({ ...c, [person.name]: e.target.value.trim() }))} className="ml-2 w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100" />
            </label>
            <span className="text-slate-400">{data.accounts.find(a => a.code === account)?.name}</span>
            {person.balance !== null && person.account === account && <span className="text-slate-400">{t(person.balance >= 0 ? 'docs.reimbBalanceOwed' : 'docs.reimbBalanceAdvance', { sum: money(Math.abs(person.balance)) })}</span>}
            {ready.length > 0 && <button disabled={busyId !== null || !account} onClick={() => post(person.name, account, ready.map(p => p.id))} className="ml-auto rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{t('docs.reimbPost', { count: ready.length })}</button>}
          </div>
          <ul className="divide-y divide-slate-800/60">
            {data.purchases.filter(p => p.paidByName === person.name).map(p => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-3 text-sm text-slate-200">
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                  <div className="font-semibold">{p.series || ''}{p.number} · {p.purchaseDate}</div>
                  <div className="truncate text-xs text-slate-400">{p.clientName || '—'} · {p.personAccount ? t('docs.reimbPosted', { account: p.personAccount }) : t('docs.reimbNotPosted')}</div>
                  <div className={`mt-1 text-xs ${p.hasProof ? 'text-emerald-400' : 'text-amber-300'}`}>{p.hasProof ? '✓ ' + t('docs.proofPresent') : '⚠ ' + t('docs.proofMissing')}</div>
                  {p.bankDate && <div className="mt-1 text-xs text-amber-300">{t('docs.reimbBankWarning', { date: p.bankDate, name: p.bankName || '' })}{!p.personAccount && <button disabled={busyId !== null || !account} onClick={() => post(person.name, account, [p.id])} className="ml-2 underline disabled:opacity-40">{t('docs.reimbPostAnyway')}</button>}</div>}
                </div>
                <span className="font-mono">{formatMoney(lang, p.sumWithVat)}</span>
                <label className="text-xs text-slate-400">{t('docs.reimbDate')}
                  <input type="date" min={p.purchaseDate} value={dates[p.id] || today} onChange={e => setDates(d => ({ ...d, [p.id]: e.target.value }))} className="ml-2 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100" />
                </label>
                <PaymentProofButton purchaseId={p.id} onDone={() => { void reload(); }} onError={setMessage} />
                <button disabled={busyId === p.id} onClick={() => mark(p)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{t('docs.reimbMark')}</button>
              </li>
            ))}
          </ul>
        </section>
      ); })}
    </div>
  );
}
