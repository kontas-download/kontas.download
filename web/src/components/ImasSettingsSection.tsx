'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n/client';

interface Settings { environment: 'OFF' | 'DEMO' | 'PRODUCTION'; csr: string | null; hasCertificate: boolean; validTo: string | null; expired: boolean; lastCheckedAt: string | null; lastError: string | null }
const button = 'rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';

/** The i.MAS certificate of the active company: request, upload, switching on, check. */
export function ImasSettingsSection() {
  const t = useT();
  const [data, setData] = useState<Settings | null>(null);
  const [soon, setSoon] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const take = (next: Settings) => { setData(next); setSoon(Boolean(next.validTo) && !next.expired && Date.parse(next.validTo!) - Date.now() < 30 * 86_400_000); };
  useEffect(() => {
    let cancelled = false;
    fetch('/api/settings/imas', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d && !cancelled) take(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  async function send(method: 'PUT' | 'DELETE' | 'POST', body?: object, done?: string): Promise<Settings | null> {
    setBusy(true); setMessage(null);
    try {
      const res = await fetch(method === 'POST' ? '/api/settings/imas/check' : '/api/settings/imas', { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const next = await res.json();
      if (!res.ok) throw new Error(next.error || t('common.error'));
      take(next);
      if (method === 'POST') setMessage(next.lastError ? { kind: 'error', text: t('api.checkFailed', { error: next.lastError }) } : { kind: 'ok', text: t('api.checkOk') });
      else setMessage({ kind: 'ok', text: done || t('api.saved') });
      return next;
    } catch (error) { setMessage({ kind: 'error', text: error instanceof Error ? error.message : t('common.error') }); return null; } finally { setBusy(false); }
  }
  function download(csr: string) {
    const url = URL.createObjectURL(new Blob([csr], { type: 'application/pkcs10' })), link = document.createElement('a');
    link.href = url; link.download = 'imas.csr'; link.click(); URL.revokeObjectURL(url);
  }
  async function certificate(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    // A certificate is about 2 KB; the server refuses anything that is not one.
    const bytes = new Uint8Array(await file.slice(0, 30_000).arrayBuffer());
    await send('PUT', { certificate: btoa(String.fromCharCode(...bytes)) });
    input.value = '';
  }

  if (!data) return <p className="text-sm text-slate-400">…</p>;
  const status = !data.hasCertificate || data.expired ? 'NOT_CONNECTED' : data.lastCheckedAt && !data.lastError ? 'CONNECTED' : 'CONFIGURED';
  return <div className="space-y-3">
    <div className="flex items-start justify-between gap-3">
      <h2 className="text-lg font-semibold text-white">{t('settings.conn_imas')}</h2>
      <span className={`text-sm font-medium ${{ NOT_CONNECTED: 'text-slate-400', CONFIGURED: 'text-amber-300', CONNECTED: 'text-emerald-400' }[status]}`}>{t('api.status')}: {t(`api.status${status}`)}</span>
    </div>
    <p className="text-sm text-slate-400">{t('imas.intro')}</p>
    {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-2 text-sm ${message.kind === 'error' ? 'border-rose-800 bg-rose-950/40 text-rose-300' : 'border-emerald-800 bg-emerald-950/40 text-emerald-300'}`}>{message.text}</p>}
    {data.validTo && <p className={`text-sm ${data.expired ? 'text-rose-300' : 'text-emerald-400'}`}>{t(data.expired ? 'imas.expired' : 'imas.validTo', { date: data.validTo.slice(0, 10) })}</p>}
    {soon && !data.csr && <p className="text-sm text-amber-300">{t('imas.expiresSoon')}</p>}
    {(!data.hasCertificate || data.csr) && <ol className="space-y-1 text-sm text-slate-300"><li>{t('imas.step1')}</li><li>{t('imas.step2')}</li><li>{t('imas.step3')}</li></ol>}
    <div className="flex flex-wrap gap-3">
      {data.csr ? <>
        <button type="button" disabled={busy} onClick={() => download(data.csr!)} className={button}>{t('imas.downloadRequest')}</button>
        <label className={`${button} cursor-pointer focus-within:border-emerald-500`}>{t('imas.uploadCertificate')}<input type="file" accept=".crt,.cer,.pem,.der" disabled={busy} onChange={e => void certificate(e.target)} className="sr-only" /></label>
      </> : <button type="button" disabled={busy} onClick={() => void send('PUT', { action: 'request' }).then(next => { if (next?.csr) download(next.csr); })} className={button}>{t(data.hasCertificate ? 'imas.renew' : 'imas.makeRequest')}</button>}
    </div>
    {data.hasCertificate && <label className="block text-xs font-medium text-slate-400">{t('api.environment')}
      <select value={data.environment} disabled={busy} onChange={e => void send('PUT', { environment: e.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none">
        {(['OFF', 'DEMO', 'PRODUCTION'] as const).map(e => <option key={e} value={e}>{t(`imas.env${e}`)}</option>)}
      </select>
    </label>}
    {data.lastCheckedAt && <p className="text-xs text-slate-500">{t('api.lastChecked', { at: data.lastCheckedAt.slice(0, 16).replace('T', ' ') + ' UTC' })}</p>}
    {(data.hasCertificate || data.csr) && <div className="flex flex-wrap gap-3">
      {data.hasCertificate && data.environment !== 'OFF' && !data.expired && <button type="button" disabled={busy} onClick={() => void send('POST')} className={button}>{t('api.check')}</button>}
      <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('imas.confirmRemove'))) void send('DELETE', undefined, t('api.removed')); }} className={`${button} text-rose-300`}>{t('api.remove')}</button>
    </div>}
  </div>;
}
