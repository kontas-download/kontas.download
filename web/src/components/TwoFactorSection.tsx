'use client';

import React, { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n/client';

const secondary = 'rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';
const primary = 'rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors';
const input = 'mt-1 block w-full max-w-xs rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none';
type Action = 'start' | 'codes' | 'disable';

/** Second step of signing in for the signed-in user: turning on with a QR code, recovery codes, turning off. */
export function TwoFactorSection() {
  const t = useT();
  const [status, setStatus] = useState<{ enabled: boolean; recoveryCodesLeft: number } | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: { size: number; path: string } } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/two-factor', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d && !cancelled) setStatus(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const begin = (next: Action | null) => { setAction(next); setSetup(null); setCodes(null); setPassword(''); setCode(''); setError(''); };
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const body = setup ? { action: 'confirm', code } : { action, password, code };
      const res = await fetch('/api/auth/two-factor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || t('users.saveError')); setCode(''); return; }
      if (data.secret) { setSetup(data); setPassword(''); setCode(''); return; }
      begin(null);
      if (data.recoveryCodes) { setCodes(data.recoveryCodes); setStatus({ enabled: true, recoveryCodesLeft: data.recoveryCodes.length }); } else setStatus(data);
    } catch { setError(t('users.saveError')); } finally { setBusy(false); }
  }
  function download(list: string[]) {
    const url = URL.createObjectURL(new Blob([list.join('\r\n') + '\r\n'], { type: 'text/plain' })), link = document.createElement('a');
    link.href = url; link.download = 'kontas-download-recovery-codes.txt'; link.click(); URL.revokeObjectURL(url);
  }

  if (!status) return null;
  const codeField = <label className="block text-xs font-semibold text-slate-300">{t(setup ? 'twoFactor.appCode' : 'twoFactor.anyCode')}
    <input required autoComplete="one-time-code" inputMode={setup ? 'numeric' : 'text'} maxLength={30} value={code} onChange={e => setCode(e.target.value)} className={input} />
  </label>;
  return <div className="mt-6 space-y-3 border-t border-slate-800 pt-4">
    <h3 className="text-sm font-semibold text-white">{t('twoFactor.title')}: <span className={status.enabled ? 'text-emerald-400' : 'text-slate-400'}>{t(status.enabled ? 'twoFactor.on' : 'twoFactor.off')}</span></h3>
    <p className="text-sm text-slate-400">{t('twoFactor.intro')}</p>
    {status.enabled && !codes && <p className={`text-sm ${status.recoveryCodesLeft < 3 ? 'text-amber-300' : 'text-slate-400'}`}>{t('twoFactor.left', { n: status.recoveryCodesLeft })}</p>}
    {codes && <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
      <p className="text-sm font-semibold text-amber-200">{t('twoFactor.codesTitle')}</p>
      <p className="text-xs text-amber-200">{t('twoFactor.codesHint')}</p>
      <ul className="grid gap-1 font-mono text-sm text-white sm:grid-cols-2">{codes.map(c => <li key={c} className="select-all">{c}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => download(codes)} className={secondary}>{t('twoFactor.download')}</button>
        <button type="button" onClick={() => setCodes(null)} className={primary}>{t('twoFactor.saved')}</button>
      </div>
    </div>}
    {!action && !codes && <div className="flex flex-wrap gap-2">
      {status.enabled ? <>
        <button type="button" onClick={() => begin('codes')} className={secondary}>{t('twoFactor.newCodes')}</button>
        <button type="button" onClick={() => begin('disable')} className={secondary}>{t('twoFactor.disable')}</button>
      </> : <button type="button" onClick={() => begin('start')} className={secondary}>{t('twoFactor.enable')}</button>}
    </div>}
    {action && <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-700 bg-slate-950 p-4">
      <p className="text-sm text-slate-200">{t(setup ? 'twoFactor.scan' : `twoFactor.ask_${action}`)}</p>
      {setup && <>
        {/* Black on white in both themes: a phone camera needs the contrast and the margin. */}
        <svg role="img" aria-label={t('twoFactor.qr')} viewBox={`-4 -4 ${setup.qr.size + 8} ${setup.qr.size + 8}`} width={220} height={220} shapeRendering="crispEdges" className="max-w-full rounded-lg">
          <rect x={-4} y={-4} width={setup.qr.size + 8} height={setup.qr.size + 8} fill="#ffffff" /><path d={setup.qr.path} fill="#000000" />
        </svg>
        <p className="text-xs text-slate-400">{t('twoFactor.manual')} <code className="select-all break-all font-mono text-slate-200">{setup.secret.match(/.{4}/g)!.join(' ')}</code></p>
      </>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {!setup && <label className="block text-xs font-semibold text-slate-300">{t('users.currentPassword')}
        <input type="password" required autoComplete="current-password" maxLength={1024} value={password} onChange={e => setPassword(e.target.value)} className={input} />
      </label>}
      {(setup || action !== 'start') && codeField}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primary}>{t(setup ? 'twoFactor.confirm' : action === 'disable' ? 'twoFactor.disable' : 'twoFactor.next')}</button>
        <button type="button" onClick={() => begin(null)} className={secondary}>{t('common.cancel')}</button>
      </div>
    </form>}
  </div>;
}
