'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';
import { parseOpeningText } from '@/lib/opening-parse';

interface Row { account: string; debit: string; credit: string; clientName: string }
interface State { date: string | null; lines: { account: string; debit: number; credit: number; clientName?: string | null }[]; firstEntryDate: string | null; locked: boolean; entriesBefore: number | null }

const empty = (): Row => ({ account: '', debit: '', credit: '', clientName: '' });
const num = (v: string) => { const n = Number(v.replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };

export function OpeningClient({ companyId, accounts, clients, defaultDate }: { companyId: number; accounts: { code: string; name: string }[]; clients: string[]; defaultDate: string }) {
  const { t, lang } = useI18n();
  const [date, setDate] = useState(defaultDate);
  const [rows, setRows] = useState<Row[]>([empty(), empty(), empty()]);
  const [saved, setSaved] = useState<State | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [badLine, setBadLine] = useState<number | null>(null);
  const names = useMemo(() => new Map(accounts.map(a => [a.code, a.name])), [accounts]);

  const apply = useCallback((s: State) => {
    setSaved(s);
    if (s.date) setDate(s.date);
    if (s.lines.length) setRows([...s.lines.map(l => ({ account: l.account, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '', clientName: l.clientName || '' })), empty()]);
  }, []);
  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/opening-balances', { cache: 'no-store' });
      if (res.ok) apply(await res.json());
    })();
  }, [apply]);
  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/opening-balances?date=${date}`, { cache: 'no-store' });
      if (res.ok) setBefore((await res.json()).entriesBefore);
    })();
  }, [date]);

  const debit = rows.reduce((a, r) => a + num(r.debit), 0), credit = rows.reduce((a, r) => a + num(r.credit), 0);
  const balanced = debit === credit && debit > 0;
  const set = (i: number, patch: Partial<Row>) => setRows(rs => { const next = rs.map((r, j) => (j === i ? { ...r, ...patch } : r)); return next[next.length - 1].account ? [...next, empty()] : next; });

  function importText() {
    const parsed = parseOpeningText(paste);
    if (!parsed.lines.length) { setMessage({ kind: 'error', text: t('opening.pasteNothing') }); return; }
    setRows([...parsed.lines.map(l => ({ account: l.account, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '', clientName: l.clientName || '' })), empty()]);
    setPaste('');
    setMessage(parsed.errors.length ? { kind: 'error', text: t('opening.pasteSkipped', { list: parsed.errors.slice(0, 5).join('; ') }) } : { kind: 'ok', text: t('opening.pasteDone', { n: parsed.lines.length }) });
  }

  async function save() {
    if (before && !await askConfirm(t('opening.confirmBefore', { n: before }))) return;
    setBusy(true); setMessage(null); setBadLine(null);
    try {
      const filled = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.account.trim());
      const res = await fetch('/api/opening-balances', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, date, lines: filled.map(({ r }) => ({ account: r.account.trim(), debit: r.debit, credit: r.credit, clientName: r.clientName })) }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const row = typeof body.line === 'number' ? filled[body.line - 1]?.i ?? null : null;
        setBadLine(row);
        setMessage({ kind: 'error', text: (row !== null ? t('opening.lineN', { n: row + 1 }) + ' ' : '') + (body.error || t('common.error')) });
        return;
      }
      apply(body); setMessage({ kind: 'ok', text: t('opening.saved') });
    } finally { setBusy(false); }
  }

  async function clear() {
    if (!await askConfirm(t('opening.confirmClear'))) return;
    setBusy(true); setMessage(null);
    try {
      const res = await fetch('/api/opening-balances', { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage({ kind: 'error', text: body.error || t('common.error') }); return; }
      setSaved(body); setRows([empty(), empty(), empty()]); setMessage({ kind: 'ok', text: t('opening.cleared') });
    } finally { setBusy(false); }
  }

  const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100';
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><BookOpen className="w-6 h-6 text-emerald-400" aria-hidden />{t('opening.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('opening.intro')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
        <label className="flex flex-col gap-1">{t('opening.date')}
          <input type="date" value={date} onChange={e => setDate(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
        </label>
        {saved?.date && <p className="text-emerald-300">{t('opening.savedOn', { date: saved.date, n: saved.lines.length })}</p>}
      </div>
      {!!before && <p role="alert" className="rounded-xl border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">{t('opening.warnBefore', { n: before, date })}</p>}
      {saved?.locked && <p className="rounded-xl border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">{t('opening.locked')}</p>}
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm ${message.kind === 'error' ? 'border-rose-800 bg-rose-950/40 text-rose-200' : 'border-emerald-800 bg-emerald-950/30 text-emerald-200'}`}>{message.text}</p>}

      <details className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
        <summary className="cursor-pointer font-semibold text-white">{t('opening.pasteTitle')}</summary>
        <p className="mt-2 text-xs text-slate-400">{t('opening.pasteHint')}</p>
        <textarea aria-label={t('opening.pasteHint')} value={paste} onChange={e => setPaste(e.target.value)} rows={6} className={`${input} mt-2 font-mono text-xs`} placeholder={'2410;1200,00;;UAB Pirkėjas\n4430;;800,00;UAB Tiekėjas\n2711;5000;\n301;;5400'} />
        <button type="button" onClick={importText} disabled={!paste.trim()} className="mt-2 rounded-lg border border-slate-600 px-3 py-1.5 font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50">{t('opening.pasteApply')}</button>
      </details>

      <section className="rounded-xl border border-slate-800 bg-slate-900">
        <datalist id="opening-accounts">{accounts.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
        <datalist id="opening-clients">{clients.map(c => <option key={c} value={c} />)}</datalist>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-xs text-slate-400"><tr>
            <th className="p-2 text-left">{t('opening.account')}</th><th className="p-2 text-left">{t('opening.accountName')}</th>
            <th className="p-2 text-right">{t('opening.debit')}</th><th className="p-2 text-right">{t('opening.credit')}</th><th className="p-2 text-left">{t('opening.client')}</th><th />
          </tr></thead>
          <tbody className="divide-y divide-slate-800/60">{rows.map((r, i) => (
            <tr key={i} className={badLine === i ? 'bg-rose-950/40' : ''}>
              <td className="p-2 w-28" data-label={t('opening.account')}><input list="opening-accounts" value={r.account} onChange={e => set(i, { account: e.target.value })} aria-label={t('opening.account')} className={`${input} font-mono`} /></td>
              <td className="p-2 text-slate-400" data-label={t('opening.accountName')}>{r.account ? names.get(r.account.trim()) || <span className="text-rose-300">{t('opening.unknown')}</span> : ''}</td>
              <td className="p-2 w-36" data-label={t('opening.debit')}><input inputMode="decimal" value={r.debit} onChange={e => set(i, { debit: e.target.value })} aria-label={t('opening.debit')} className={`${input} text-right font-mono`} /></td>
              <td className="p-2 w-36" data-label={t('opening.credit')}><input inputMode="decimal" value={r.credit} onChange={e => set(i, { credit: e.target.value })} aria-label={t('opening.credit')} className={`${input} text-right font-mono`} /></td>
              <td className="p-2 min-w-48" data-label={t('opening.client')}><input list="opening-clients" value={r.clientName} onChange={e => set(i, { clientName: e.target.value })} aria-label={t('opening.client')} className={input} /></td>
              <td className="p-2 w-10">{rows.length > 1 && <button type="button" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} aria-label={t('opening.remove')} className="text-slate-500 hover:text-rose-300">×</button>}</td>
            </tr>
          ))}</tbody>
          <tfoot className="text-sm font-semibold"><tr>
            <td className="p-2" colSpan={2}>{t('opening.total')}</td>
            <td className="p-2 text-right font-mono">{formatMoney(lang, debit / 100)}</td>
            <td className="p-2 text-right font-mono">{formatMoney(lang, credit / 100)}</td>
            <td className={`p-2 ${balanced ? 'text-emerald-400' : 'text-amber-300'}`} colSpan={2}>{balanced ? t('opening.balanced') : t('opening.difference', { amount: formatMoney(lang, (debit - credit) / 100) })}</td>
          </tr></tfoot>
        </table></div>
      </section>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={save} disabled={busy || !balanced || saved?.locked} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('opening.save')}</button>
        {saved?.date && <button type="button" onClick={clear} disabled={busy || saved.locked} className="rounded-lg border border-rose-700 px-4 py-2 text-sm font-semibold text-rose-200 hover:bg-rose-950 disabled:opacity-50">{t('opening.clear')}</button>}
      </div>
    </div>
  );
}
