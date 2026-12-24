'use client';
import { useState } from 'react';
import { useT } from '@/lib/i18n/client';

const card = 'rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3';
const input = 'block mt-1 w-full h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none';

/** The address of this installation: links in letters and the return address of the bank permission use it. */
export function BaseUrlCard({ initial, effective, admin }: { initial: string; effective: string; admin: boolean }) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const [shown, setShown] = useState(effective);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMessage(null);
    try {
      const res = await fetch('/api/settings/api/app-url', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseUrl: value }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('common.error'));
      setValue(data.baseUrl); setShown(data.effectiveBaseUrl); setMessage({ kind: 'ok', text: t('api.saved') });
    } catch (error) { setMessage({ kind: 'error', text: error instanceof Error ? error.message : t('common.error') }); } finally { setBusy(false); }
  }
  return <section id="address" className={card} aria-label={t('api.baseTitle')}>
    <h2 className="text-lg font-semibold text-white">{t('api.baseTitle')}</h2>
    <p className="text-sm text-slate-400">{t('api.baseIntro')}</p>
    {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-2 text-sm ${message.kind === 'error' ? 'border-rose-800 bg-rose-950/40 text-rose-300' : 'border-emerald-800 bg-emerald-950/40 text-emerald-300'}`}>{message.text}</p>}
    <form onSubmit={save} className="space-y-3">
      <label className="block text-xs font-medium text-slate-400">{t('api.baseLabel')}
        <input type="url" value={value} disabled={!admin || busy} onChange={e => setValue(e.target.value)} placeholder="https://apskaita.example.lt" className={`${input} disabled:opacity-50`} />
      </label>
      <p className="text-xs text-slate-500">{t('api.baseEffective', { url: shown || t('api.baseNone') })}</p>
      {admin ? <button disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{busy ? t('api.saving') : t('api.save')}</button> : <p className="text-xs text-slate-500">{t('api.baseAdminOnly')}</p>}
    </form>
  </section>;
}
