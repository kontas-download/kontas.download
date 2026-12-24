'use client';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n/client';

interface Rule { direction: 'IN' | 'OUT' | 'ANY'; party: string; details: string; account: string; active: boolean }
interface Change { id: number; date: string; sum: number; clientName: string; bankFrom: string; bankTo: string; counterFrom: string; counterTo: string }
const field = 'h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100';
const button = 'px-3 py-2 rounded-lg border border-slate-700 text-sm disabled:opacity-50 hover:bg-slate-800 transition-colors';

// Rules for the second account of synchronized bank rows, and their explicit application to rows already imported.
export function BankRulesPanel({ onApplied }: { onApplied?: () => void }) {
  const { t } = useI18n();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [accounts, setAccounts] = useState<{ code: string; name: string }[]>([]);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function call(url: string, method = 'GET', body?: object) {
    const res = await fetch(url, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('common.error'));
    return data;
  }
  async function run(work: () => Promise<void>) {
    setBusy(true); setNotice(null);
    try { await work(); } catch (e) { setNotice({ kind: 'error', text: e instanceof Error ? e.message : t('common.error') }); } finally { setBusy(false); }
  }
  const load = (list: (Omit<Rule, 'active'> & { active: number })[]) => { setRules(list.map(({ direction, party, details, account, active }) => ({ direction, party, details, account, active: Boolean(active) }))); setDirty(false); };
  const open = () => { if (!rules) run(async () => { const data = await call('/api/bank/rules'); setAccounts(data.accounts); load(data.rules); }); };
  const edit = (list: Rule[]) => { setRules(list); setDirty(true); setChanges(null); };
  const patch = (i: number, part: Partial<Rule>) => edit(rules!.map((r, n) => n === i ? { ...r, ...part } : r));
  const up = (i: number) => { const list = [...rules!]; [list[i - 1], list[i]] = [list[i], list[i - 1]]; edit(list); };
  const save = () => run(async () => { load((await call('/api/bank/rules', 'PUT', { rules })).rules); setNotice({ kind: 'ok', text: t('bank.rules.saved') }); });
  const preview = () => run(async () => { setChanges((await call('/api/bank/rules/apply', 'POST', {})).changes); });
  const apply = () => run(async () => { const data = await call('/api/bank/rules/apply', 'POST', { commit: true }); setChanges(null); setNotice({ kind: 'ok', text: t('bank.rules.applied', { count: data.applied }) }); onApplied?.(); });
  const name = (code: string) => accounts.find(a => a.code === code)?.name ?? '';

  return (
    <details id="rules" onToggle={e => { if (e.currentTarget.open) open(); }} className="rounded-xl border border-slate-800 bg-slate-900 p-5 text-sm text-slate-200">
      <summary className="cursor-pointer text-base font-bold text-white">{t('bank.rules.title')}</summary>
      <div className="mt-3 space-y-4">
        <p className="text-slate-400">{t('bank.rules.intro')}</p>
        {notice && <div role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded border p-2 ${notice.kind === 'error' ? 'border-rose-700 bg-rose-950/30 text-rose-200' : 'border-emerald-700 bg-emerald-950/30 text-emerald-200'}`}>{notice.text}</div>}
        {rules && <>
          <datalist id="bank-rule-accounts">{accounts.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px]">
            <thead><tr className="text-left text-xs text-slate-400">{['active', 'direction', 'party', 'details', 'account'].map(k => <th key={k} className="pb-1 pr-2 font-semibold">{t(`bank.rules.${k}`)}</th>)}<th /></tr></thead>
            <tbody>{rules.map((r, i) => (
              <tr key={i} className="align-top">
                <td className="py-1 pr-2"><input type="checkbox" aria-label={t('bank.rules.active')} checked={r.active} onChange={e => patch(i, { active: e.target.checked })} className="mt-2.5 h-4 w-4 accent-emerald-500" /></td>
                <td className="py-1 pr-2"><select aria-label={t('bank.rules.direction')} value={r.direction} onChange={e => patch(i, { direction: e.target.value as Rule['direction'] })} className={field}>{(['OUT', 'IN', 'ANY'] as const).map(d => <option key={d} value={d}>{t(`bank.rules.dir${d}`)}</option>)}</select></td>
                <td className="py-1 pr-2"><input aria-label={t('bank.rules.party')} value={r.party} onChange={e => patch(i, { party: e.target.value })} className={field} /></td>
                <td className="py-1 pr-2"><input aria-label={t('bank.rules.details')} value={r.details} onChange={e => patch(i, { details: e.target.value })} className={field} /></td>
                <td className="w-56 py-1 pr-2"><input aria-label={t('bank.rules.account')} list="bank-rule-accounts" value={r.account} onChange={e => patch(i, { account: e.target.value.trim() })} className={`${field} font-mono`} /><div className="mt-0.5 text-xs text-slate-400">{name(r.account)}</div></td>
                <td className="whitespace-nowrap py-1 text-right">
                  <button type="button" disabled={i === 0} onClick={() => up(i)} aria-label={t('bank.rules.up')} title={t('bank.rules.up')} className="px-2 py-2 disabled:opacity-30">↑</button>
                  <button type="button" onClick={() => edit(rules.filter((_, n) => n !== i))} className="px-1 py-2 text-xs text-rose-300 underline">{t('bank.rules.remove')}</button>
                </td>
              </tr>))}</tbody>
          </table></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => edit([...rules, { direction: 'OUT', party: '', details: '', account: '', active: true }])} className={button}>{t('bank.rules.add')}</button>
            <button type="button" disabled={busy || !dirty} onClick={save} className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors">{t('bank.rules.save')}</button>
            <button type="button" disabled={busy || dirty} onClick={preview} className={button}>{t('bank.rules.preview')}</button>
          </div>
          {changes && (changes.length === 0 ? <p className="text-slate-400">{t('bank.rules.noChanges')}</p> : <div className="space-y-2">
            <p>{t('bank.rules.changes', { count: changes.length })}</p>
            <div className="max-h-96 overflow-auto rounded-lg border border-slate-800"><table className="w-full min-w-[640px] text-xs">
              <tbody>{changes.map(c => (
                <tr key={c.id} className="border-b border-slate-800">
                  <td className="whitespace-nowrap p-2">{c.date}</td><td className="whitespace-nowrap p-2 text-right font-mono">{c.sum.toFixed(2)} €</td><td className="p-2">{c.clientName}</td>
                  <td className="whitespace-nowrap p-2 font-mono">{c.bankFrom === c.bankTo ? c.bankTo : `${c.bankFrom} → ${c.bankTo}`}</td>
                  <td className="p-2"><span className="font-mono">{c.counterFrom === c.counterTo ? c.counterTo : `${c.counterFrom} → ${c.counterTo}`}</span> <span className="text-slate-400">{name(c.counterTo)}</span></td>
                </tr>))}</tbody>
            </table></div>
            <button type="button" disabled={busy} onClick={apply} className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors">{t('bank.rules.apply', { count: changes.length })}</button>
          </div>)}
        </>}
      </div>
    </details>
  );
}
