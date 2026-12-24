'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n/client';

const input = 'block mt-1 w-full h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none';
const PROVIDERS = [{ id: 'enablebanking', label: 'Enable Banking' }];
interface View { applicationId: string; environment: 'PRODUCTION' | 'SANDBOX'; enabled: boolean; hasKey: boolean; redirectUrl: string }

// Per-company settings of the bank synchronization provider. The private key is write-only: the server only says whether one is stored.
export function BankSyncSettingsSection() {
  const t = useT();
  const [provider, setProvider] = useState(PROVIDERS[0].id);
  const [view, setView] = useState<View | null>(null);
  const [applicationId, setApplicationId] = useState('');
  const [environment, setEnvironment] = useState<View['environment']>('PRODUCTION');
  const [enabled, setEnabled] = useState(false);
  const [privateKey, setPrivateKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const url = `/api/bank/connect/${provider}/settings`;

  function apply(d: View) { setView(d); setApplicationId(d.applicationId); setEnvironment(d.environment); setEnabled(d.enabled); }
  useEffect(() => {
    let cancelled = false;
    fetch(url).then(r => r.json()).then(d => { if (!cancelled) apply(d); }).catch(() => { if (!cancelled) setMessage({ kind: 'error', text: t('common.error') }); });
    return () => { cancelled = true; };
  }, [url, t]);

  async function save() {
    setBusy(true); setMessage(null);
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ applicationId, environment, enabled, ...(privateKey.trim() ? { privateKey } : {}) }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('common.error'));
      apply(data); setPrivateKey(''); setMessage({ kind: 'ok', text: t('bank.sync.saved') });
    } catch (error) { setMessage({ kind: 'error', text: error instanceof Error ? error.message : t('common.error') }); } finally { setBusy(false); }
  }
  async function copy() {
    if (!view?.redirectUrl) return;
    try { await navigator.clipboard.writeText(view.redirectUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the field is selectable */ }
  }

  return <div className="space-y-3">
    <p className="text-sm text-slate-400">{t('bank.sync.intro')}</p>
    {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-2 text-sm ${message.kind === 'error' ? 'border-rose-800 bg-rose-950/40 text-rose-300' : 'border-emerald-800 bg-emerald-950/40 text-emerald-300'}`}>{message.text}</p>}
    <fieldset disabled={!view || busy} className="space-y-3 disabled:opacity-50">
      <label className="block text-xs font-medium text-slate-400">{t('bank.sync.provider')}
        <select value={provider} onChange={e => setProvider(e.target.value)} className={input}>{PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
      </label>
      <label className="block text-xs font-medium text-slate-400">{t('bank.sync.appId')}
        <input type="text" autoComplete="off" value={applicationId} onChange={e => setApplicationId(e.target.value)} className={input} />
      </label>
      <label className="block text-xs font-medium text-slate-400">{t('bank.sync.environment')}
        <select value={environment} onChange={e => setEnvironment(e.target.value as View['environment'])} className={input}>
          <option value="PRODUCTION">{t('bank.sync.envProduction')}</option><option value="SANDBOX">{t('bank.sync.envSandbox')}</option>
        </select>
      </label>
      <div className="text-xs font-medium text-slate-400">
        <label>{t('bank.sync.privateKey')}
          <textarea value={privateKey} onChange={e => setPrivateKey(e.target.value)} rows={4} autoComplete="off" spellCheck={false} placeholder={view?.hasKey ? t('bank.sync.keyStored') : t('bank.sync.keyPlaceholder')} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="mt-2 inline-block cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800 transition-colors">{t('bank.sync.keyFile')}
          <input type="file" accept=".pem,.key,text/plain" className="sr-only" onChange={async e => { const f = e.target.files?.[0]; if (f) setPrivateKey(await f.text()); e.target.value = ''; }} />
        </label>
        {view?.hasKey && !privateKey && <span className="ml-3 text-sm text-emerald-400">{t('bank.sync.keyStored')}</span>}
      </div>
      <div className="text-xs font-medium text-slate-400">{t('bank.sync.redirectUrl')}
        {view?.redirectUrl
          ? <div className="mt-1 flex gap-2"><input aria-label={t('bank.sync.redirectUrl')} readOnly value={view.redirectUrl} onFocus={e => e.currentTarget.select()} className={`${input} mt-0 font-mono`} /><button type="button" onClick={copy} className="shrink-0 rounded-lg border border-slate-700 px-3 text-sm text-slate-200 hover:bg-slate-800">{copied ? t('bank.sync.copied') : t('bank.sync.copy')}</button></div>
          : <p className="mt-1 text-sm text-amber-300">{t('bank.sync.redirectMissing')}</p>}
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> {t('bank.sync.enable')}</label>
    </fieldset>
    <div className="flex justify-end"><button type="button" disabled={!view || busy} onClick={save} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{t('bank.sync.save')}</button></div>
  </div>;
}
