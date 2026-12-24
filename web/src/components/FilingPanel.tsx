'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n/client';

interface Attempt { id: number; at: string; action: 'SUBMIT' | 'CHECK'; result: string; message: string; ref: string | null }
interface Info { provider: { id: string; label: string; manualUrl: string; ready: boolean } | null; attempts: Attempt[] }
interface Outcome { result: string; message: string; link: string | null }

const tone = (result: string) => result === 'ERROR' || result === 'REJECTED' ? 'border-rose-800 bg-rose-950/40 text-rose-200'
  : result === 'UNKNOWN' || result === 'SENDING' ? 'border-amber-800 bg-amber-950/40 text-amber-200' : result === 'ACCEPTED' ? 'border-emerald-800 bg-emerald-950/40 text-emerald-200' : 'border-sky-800 bg-sky-950/30 text-sky-200';
const button = 'rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';

/** Sending one prepared file to EDS or EDAS: confirm, send, check the state, history. Shows nothing for a form without a system. */
export function FilingPanel({ companyId, code, periodEnd, employeeId, blocked = false }: { companyId: number; code: string; periodEnd: string; employeeId?: number; blocked?: boolean }) {
  const t = useT();
  const [info, setInfo] = useState<Info | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/tax-calendar/filing?code=${code}&periodEnd=${periodEnd}${employeeId ? `&employeeId=${employeeId}` : ''}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null).then(d => { if (d && !cancelled) setInfo(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, [code, periodEnd, employeeId]);

  if (!info?.provider) return null;
  const { provider, attempts } = info;
  const last = attempts.find(a => a.action === 'SUBMIT');
  const sent = !!last && ['SENDING', 'SUBMITTED', 'ACCEPTED', 'UNKNOWN'].includes(last.result);

  async function run(action: 'submit' | 'check') {
    setBusy(true); setOutcome(null); setAsking(false);
    try {
      const res = await fetch('/api/tax-calendar/filing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, code, periodEnd, employeeId, action, again: action === 'submit' && sent }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setOutcome({ result: 'ERROR', message: data.error || t('tax.cal.filingFailed'), link: null }); return; }
      setOutcome(data.result);
      setInfo(i => i && { ...i, attempts: data.attempts });
    } catch { setOutcome({ result: 'UNKNOWN', message: t('tax.cal.filingFailed'), link: null }); } finally { setBusy(false); }
  }

  return <div className="space-y-2">
    {provider.ready ? <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy || blocked} onClick={() => setAsking(true)} className={button}>{busy ? t('tax.cal.filingBusy') : t(sent ? 'tax.cal.sendAgain' : 'tax.cal.sendTo', { system: provider.label })}</button>
      {attempts.some(a => a.ref) && <button type="button" disabled={busy} onClick={() => void run('check')} className={button}>{t('tax.cal.checkStatus')}</button>}
    </div> : <p className="text-xs text-slate-400">{t('tax.cal.notReady', { system: provider.label })} <Link href="/settings/api" className="font-semibold text-emerald-300">{t('tax.cal.apiSettingsLink')}</Link></p>}
    {asking && <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200">
      <p>{t(`tax.cal.confirm.${provider.id}`)}</p>
      {code === 'FR0600' && <p className="text-amber-300">{t('tax.cal.isafSeparate')}</p>}
      {sent && <p className="text-amber-300">{t('tax.cal.alreadySent', { at: last.at.slice(0, 16).replace('T', ' ') })}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => void run('submit')} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 transition-colors">{t('tax.cal.sendNow')}</button>
        <button type="button" onClick={() => setAsking(false)} className={button}>{t('tax.cal.sendCancel')}</button>
      </div>
    </div>}
    {outcome && <div role={outcome.result === 'ERROR' ? 'alert' : 'status'} className={`space-y-1 rounded-lg border p-3 text-xs ${tone(outcome.result)}`}>
      <p>{outcome.message}</p>
      {outcome.link ? <p><a href={outcome.link} target="_blank" rel="noreferrer" className="font-semibold underline">{t('tax.cal.openDraft')}</a></p>
        : outcome.result === 'SUBMITTED' && <p><a href={provider.manualUrl} target="_blank" rel="noreferrer" className="font-semibold underline">{t('tax.cal.openSystem', { system: provider.label })}</a></p>}
    </div>}
    {attempts.length > 0 && <details className="text-xs text-slate-400">
      <summary className="cursor-pointer">{t('tax.cal.attemptsTitle')} ({attempts.length})</summary>
      <ul className="mt-1 space-y-1">{attempts.map(a => <li key={a.id}>{a.at.slice(0, 16).replace('T', ' ')} UTC · {t(a.action === 'SUBMIT' ? 'tax.cal.attemptSubmit' : 'tax.cal.attemptCheck')} · {t(`tax.cal.result.${a.result}`)}{a.message && ` – ${a.message}`}</li>)}</ul>
    </details>}
  </div>;
}
