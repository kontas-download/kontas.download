'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n/client';

interface VmiError { severity: string; code: string; text: string }
interface Register { number: string; type: string; status: string; errors: VmiError[]; foreignParts?: boolean }
interface Transfer { id: number; at: string; action: string; result: string; message: string; registers: Register[]; errors: VmiError[] }
interface Info { settings: { environment: 'OFF' | 'DEMO' | 'PRODUCTION'; hasCertificate: boolean; validTo: string | null; expired: boolean }; stage: string; current: Transfer | null; transfers: Transfer[] }

const button = 'rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';
const primary = 'rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors';
const tone = (stage: string) => ['ERROR', 'REJECTED', 'FILE_REJECTED', 'BLOCKED'].includes(stage) ? 'border-rose-800 bg-rose-950/40 text-rose-200'
  : ['UNKNOWN', 'SENDING', 'READY'].includes(stage) ? 'border-amber-800 bg-amber-950/40 text-amber-200' : stage === 'ACCEPTED' ? 'border-emerald-800 bg-emerald-950/40 text-emerald-200' : 'border-sky-800 bg-sky-950/30 text-sky-200';
const stamp = (at: string) => at.slice(0, 16).replace('T', ' ') + ' UTC';

function Errors({ list }: { list: VmiError[] }) {
  return list.length ? <ul className="list-disc space-y-1 pl-5">{list.map((e, i) => <li key={i}>{[e.code, e.text].filter(Boolean).join(': ')}</li>)}</ul> : null;
}

/** Filing the i.SAF registers of one month or half-year: upload, check, confirm. Only the last step files them with VMI. */
export function ImasPanel({ companyId, start, end }: { companyId: number; start: string; end: string }) {
  const t = useT();
  const [info, setInfo] = useState<Info | null>(null);
  const [asking, setAsking] = useState<'upload' | 'submit' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const whole = end.slice(0, 7) === start.slice(0, 7) || Number(end.slice(5, 7)) - Number(start.slice(5, 7)) === 5;

  useEffect(() => {
    if (!whole) return;
    let cancelled = false;
    fetch(`/api/tax-reports/isaf/imas?start=${start}&end=${end}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d && !cancelled) setInfo(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, [start, end, whole]);

  async function run(action: 'upload' | 'check' | 'submit') {
    setBusy(true); setError(''); setAsking(null);
    try {
      const res = await fetch('/api/tax-reports/isaf/imas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, start, end, action, again: action === 'upload' && stage !== 'NONE' }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || t('imas.failed')); return; }
      setInfo(data);
      const last: Transfer | undefined = data.transfers[0];
      if (last?.result === 'ERROR') setError([last.message, ...last.errors.map(e => [e.code, e.text].filter(Boolean).join(': '))].join(' '));
    } catch { setError(t('imas.failed')); } finally { setBusy(false); }
  }

  const stage = info?.stage ?? 'NONE', current = info?.current ?? null;
  const ready = Boolean(info?.settings.hasCertificate && info.settings.environment !== 'OFF' && !info.settings.expired);
  const name = (r: Register) => t('imas.register', { type: t(`imas.type_${r.type}`), number: r.number, status: t(`imas.status_${r.status}`) });

  return <section aria-label={t('imas.panelTitle')} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-sm font-semibold text-white">{t('imas.panelTitle')}</h2>
      {whole && <span className="text-xs text-slate-400">{t('imas.period', { start, end })}</span>}
    </div>
    {!whole ? <p className="text-xs text-slate-400">{t('imas.choosePeriod')}</p> : info && <>
      {!ready && <p className="text-xs text-slate-400">{info.settings.expired ? t('imas.expired', { date: info.settings.validTo!.slice(0, 10) }) : t('imas.notReady')} <Link href="/settings/api" className="font-semibold text-emerald-300">{t('tax.cal.apiSettingsLink')}</Link></p>}
      {info.settings.environment === 'DEMO' && <p className="text-xs text-amber-300">{t('imas.demo')}</p>}
      {current && <div role="status" className={`space-y-2 rounded-lg border p-3 text-xs ${tone(stage)}`}>
        <p className="font-semibold">{current.message || t(`imas.stage_${stage}`)}</p>
        <Errors list={current.errors} />
        {current.registers.map(r => <div key={r.number} className="space-y-1"><p>{name(r)}</p>{r.foreignParts && <p>{t('imas.foreignParts')}</p>}<Errors list={r.errors} /></div>)}
        <p>{stamp(current.at)}</p>
      </div>}
      {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</p>}
      {ready && <div className="flex flex-wrap items-center gap-2">
        {busy ? <span className="text-xs text-slate-400">{t('imas.busy')}</span> : <>
          <button type="button" onClick={() => setAsking('upload')} className={stage === 'NONE' ? primary : button}>{t(stage === 'NONE' ? 'imas.upload' : 'imas.uploadAgain')}</button>
          {stage !== 'NONE' && <button type="button" onClick={() => void run('check')} className={button}>{t('imas.check')}</button>}
          {stage === 'READY' && <button type="button" onClick={() => setAsking('submit')} className={primary}>{t('imas.submit')}</button>}
        </>}
      </div>}
      {asking && !busy && <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200">
        <p>{t(asking === 'submit' ? 'imas.confirmSubmit' : stage === 'NONE' ? 'imas.confirmUpload' : 'imas.confirmAgain')}</p>
        {asking === 'submit' && <ul className="list-disc pl-5">{current?.registers.map(r => <li key={r.number}>{name(r)}</li>)}</ul>}
        <div className="flex gap-2">
          <button type="button" onClick={() => void run(asking)} className={primary}>{t(asking === 'submit' ? 'imas.yesSubmit' : 'imas.yesUpload')}</button>
          <button type="button" onClick={() => setAsking(null)} className={button}>{t('imas.cancel')}</button>
        </div>
      </div>}
      {info.transfers.length > 0 && <details className="text-xs text-slate-400">
        <summary className="cursor-pointer">{t('imas.history')} ({info.transfers.length})</summary>
        <ul className="mt-1 space-y-1">{info.transfers.map(x => <li key={x.id}>{stamp(x.at)} · {t(`imas.action_${x.action}`)} · {x.message || t(`imas.stage_${x.result}`)}</li>)}</ul>
      </details>}
    </>}
  </section>;
}
