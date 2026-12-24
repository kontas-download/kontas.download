'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n/client';

const empty = { host: '', port: 587, secure: false, sender: '', username: '', password: '', enabled: false, hasPassword: false, clearPassword: false };
const input = 'block mt-1 w-full h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none';
const lbl = 'block text-xs font-medium text-slate-400';
const box = 'h-4 w-4 accent-emerald-500';

/** Outgoing mail of one company: on/off, server, sender and password. The password is write-only. */
export function SmtpForm({ company }: { company: { id: number; email?: string | null } }) {
  const t = useT();
  const [form, setForm] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/companies/${company.id}/smtp`);
        const data = await r.json();
        if (!r.ok) throw Error(data.error);
        if (!cancelled) setForm({ ...empty, ...data, sender: data.sender || company.email || '' });
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : t('common.error')); } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [company.id, company.email, t]);
  const set = (patch: Partial<typeof empty>) => { setForm({ ...form, ...patch }); setSaved(false); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setSaved(false);
    try {
      const r = await fetch(`/api/companies/${company.id}/smtp`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      setForm({ ...empty, ...data }); setSaved(true);
    } catch (e) { setError(e instanceof Error ? e.message : t('common.error')); } finally { setBusy(false); }
  }
  return <form onSubmit={save} className="space-y-3">
    <p className="text-sm text-slate-400">{t('companies.smtpIntro')}</p>
    {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-2 text-sm text-rose-300">{error}</p>}
    {saved && <p role="status" className="text-sm text-emerald-400">{t('companies.settingsSaved')}</p>}
    <fieldset disabled={loading || busy} className="space-y-3 disabled:opacity-50">
      <label className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" className={box} checked={form.enabled} onChange={e => set({ enabled: e.target.checked })} /> {t('companies.smtpEnable')}</label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={lbl}>{t('companies.smtpSender')}<input required type="email" value={form.sender} onChange={e => set({ sender: e.target.value })} className={input} /></label>
        <label className={lbl}>{t('companies.smtpServer')}<input required value={form.host} onChange={e => set({ host: e.target.value })} className={input} placeholder="smtp.example.com" /></label>
        <label className={lbl}>{t('companies.smtpUsername')}<input autoComplete="off" value={form.username} onChange={e => set({ username: e.target.value })} className={input} /></label>
        <label className={lbl}>{t('companies.smtpPassword')}<input type="password" autoComplete="new-password" value={form.password} onChange={e => set({ password: e.target.value, clearPassword: false })} placeholder={form.hasPassword ? t('companies.smtpPasswordKept') : ''} className={input} /></label>
        <label className={lbl}>{t('companies.smtpEncryption')}<select value={String(form.secure)} onChange={e => set({ secure: e.target.value === 'true' })} className={input}><option value="false">{t('companies.smtpStarttls')}</option><option value="true">{t('companies.smtpTls')}</option></select></label>
        <label className={lbl}>{t('companies.smtpPort')}<input required type="number" min={1} max={65535} value={form.port} onChange={e => set({ port: Number(e.target.value) })} className={input} /></label>
      </div>
      {form.hasPassword && <label className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" className={box} checked={form.clearPassword} onChange={e => set({ clearPassword: e.target.checked, password: '' })} /> {t('companies.smtpClearPassword')}</label>}
    </fieldset>
    <div className="flex justify-end"><button disabled={loading || busy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{busy ? t('companies.saving') : t('common.save')}</button></div>
  </form>;
}
