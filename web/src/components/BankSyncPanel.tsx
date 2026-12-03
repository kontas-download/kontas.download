'use client';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';

const PROVIDER = 'enablebanking';
const base = `/api/bank/connect/${PROVIDER}`;
const field = 'h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100';
interface Settings { enabled: boolean; hasKey: boolean; applicationId: string }
interface Institution { name: string; country: string }
interface Session { id: number; aspspName: string; validUntil: string | null; status: string }
interface Account { id: number; sessionRowId: number; iban: string; name: string | null; enabled: number; autoSync: number; ledgerAccount: string; syncFrom: string | null; lastSyncedAt: string | null; lastError: string | null }
interface Result { ok: boolean; accountId: number; inserted: number; duplicates: number; overlap: number; availableFrom?: string | null; error?: string }
type Notice = { kind: 'ok' | 'error'; text: string };

// Automatic bank statement import: connect a bank through the provider, choose accounts, synchronize now. Shown once the settings are enabled.
export function BankSyncPanel({ onImported }: { onImported?: () => void } = {}) {
  const { t, lang } = useI18n();
  const params = useSearchParams();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [country, setCountry] = useState('LT');
  const [institution, setInstitution] = useState('');
  const [period, setPeriod] = useState({ from: '', to: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(() => {
    const flag = params.get('bankConnect');
    return flag === 'ok' ? { kind: 'ok', text: t('bank.sync.connectedOk') } : flag === 'error' ? { kind: 'error', text: t('bank.sync.connectedError') } : null;
  });
  // Folded by default; opened (and scrolled to, it sits below the table) when the bank has just sent the user back here.
  const [open, setOpen] = useState(notice !== null);
  const panel = useRef<HTMLDetailsElement>(null);
  const returned = useRef(notice !== null);
  useEffect(() => { if (settings && returned.current) { returned.current = false; panel.current?.scrollIntoView({ block: 'center' }); } }, [settings]);
  const when = (iso: string | null) => iso ? new Date(iso).toLocaleString(LOCALES[lang]) : t('bank.sync.never');

  async function call(url: string, init?: RequestInit) {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('common.error'));
    return data;
  }
  const fail = (e: unknown) => setNotice({ kind: 'error', text: e instanceof Error ? e.message : t('common.error') });
  async function reload() {
    const data = await call(`${base}/accounts`);
    setSessions(data.sessions); setAccounts(data.accounts);
  }
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await call(`${base}/settings`);
        if (cancelled) return;
        setSettings(s);
        if (s.enabled) await reload();
      } catch (e) { if (!cancelled) fail(e); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(work: () => Promise<void>) { setBusy(true); try { await work(); } catch (e) { fail(e); } finally { setBusy(false); } }
  const loadBanks = () => run(async () => {
    const data = await call(`${base}/institutions?country=${encodeURIComponent(country)}`);
    setInstitutions(data.institutions); setInstitution(data.institutions[0]?.name ?? '');
  });
  const connect = () => run(async () => {
    const data = await call(`${base}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: institution, country }) });
    window.location.href = data.url;
  });
  const patch = (id: number, body: object) => run(async () => {
    const row = await call(`${base}/accounts`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) });
    setAccounts(list => list.map(a => a.id === id ? { ...a, ...row } : a));
  });
  const syncNow = (days?: { from: string; to: string }) => run(async () => {
    const data = await call(`${base}/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(days ?? {}) });
    const results: Result[] = data.results;
    const lines = results.map(r => { const a = accounts.find(x => x.id === r.accountId); return r.ok ? t('bank.sync.result', { iban: a?.iban ?? '', inserted: r.inserted, duplicates: r.duplicates, overlap: r.overlap }) + (r.availableFrom === undefined ? '' : ' ' + (r.availableFrom ? t('bank.sync.availableFrom', { date: r.availableFrom }) : t('bank.sync.availableNone'))) : `${a?.iban ?? ''}: ${r.error}`; });
    setNotice({ kind: results.every(r => r.ok) ? 'ok' : 'error', text: lines.join('\n') });
    await reload();
    if (results.some(r => r.inserted)) onImported?.();
  });
  const disconnect = (id: number) => { if (!window.confirm(t('bank.sync.disconnectConfirm'))) return; return run(async () => { await call(`${base}/session`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); await reload(); }); };

  if (!settings) return notice ? <p role="alert" className="rounded-lg border border-rose-700 bg-rose-950/30 p-2 text-sm text-rose-200">{notice.text}</p> : null;
  const sessionOf = (a: Account) => sessions.find(s => s.id === a.sessionRowId);

  const active = accounts.filter(a => a.enabled);
  const problem = active.some(a => a.lastError || (sessionOf(a) && sessionOf(a)!.status !== 'AUTHORIZED'));
  const last = active.map(a => a.lastSyncedAt).filter((x): x is string => !!x).sort().pop() ?? null;

  return (
    <details ref={panel} open={open} onToggle={e => setOpen(e.currentTarget.open)} className="rounded-xl border border-slate-800 bg-slate-900 p-5 text-sm text-slate-200">
      <summary className="cursor-pointer text-base font-bold text-white">{t('bank.sync.panelTitle')}
        {active.length > 0 && <span className={`ml-3 text-xs font-normal ${problem ? 'text-amber-300' : 'text-slate-400'}`}>{problem ? t('bank.sync.attention') : `${t('bank.sync.lastSync')}: ${when(last)}`}</span>}
      </summary>
      <div className="mt-4 space-y-4">
      {notice && <div role={notice.kind === 'error' ? 'alert' : 'status'} className={`whitespace-pre-line rounded border p-2 ${notice.kind === 'error' ? 'border-rose-700 bg-rose-950/30 text-rose-200' : 'border-emerald-700 bg-emerald-950/30 text-emerald-200'}`}>{notice.text}</div>}
      {!settings.enabled ? <p className="text-slate-400">{t('bank.sync.notConfigured')} <a href="/settings/api" className="font-semibold text-emerald-300 underline">{t('bank.sync.settingsLink')}</a></p> : <>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-300">{t('bank.sync.country')}
            <input value={country} maxLength={2} onChange={e => setCountry(e.target.value.toUpperCase())} className={`${field} mt-1 block w-16`} />
          </label>
          <button disabled={busy || country.length !== 2} onClick={loadBanks} className="px-3 py-2 rounded-lg border border-slate-700 disabled:opacity-50 hover:bg-slate-800 transition-colors">{t('bank.sync.loadBanks')}</button>
          {institutions.length > 0 && <>
            <label className="text-xs text-slate-300">{t('bank.sync.institution')}
              <select value={institution} onChange={e => setInstitution(e.target.value)} className={`${field} mt-1 block`}>{institutions.map(i => <option key={i.name} value={i.name}>{i.name}</option>)}</select>
            </label>
            <button disabled={busy || !institution} onClick={connect} className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors">{t('bank.sync.connect')}</button>
          </>}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><strong>{t('bank.sync.accounts')}</strong>
            {accounts.some(a => a.enabled) && <button disabled={busy} onClick={() => syncNow()} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors">{t('bank.sync.syncNow')}</button>}
          </div>
          {accounts.length === 0 && <p className="text-slate-400">{t('bank.sync.noAccounts')}</p>}
          {accounts.map(a => { const s = sessionOf(a); const ended = !!s && s.status !== 'AUTHORIZED'; return (
            <div key={a.id} className="space-y-1 border-t border-slate-800 pt-2">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={!!a.enabled} disabled={busy || ended} onChange={e => patch(a.id, { enabled: e.target.checked })} /><span className="font-mono">{a.iban}</span></label>
                {a.name && <span className="text-slate-400">{a.name}</span>}
                {s && <span className="text-xs text-slate-400">{s.aspspName}</span>}
                <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={!!a.autoSync} disabled={busy || ended} onChange={e => patch(a.id, { autoSync: e.target.checked })} />{t('bank.sync.auto')}</label>
                <label className="ml-auto flex items-center gap-2 text-xs text-slate-300">{t('bank.sync.ledger')}
                  <input key={a.ledgerAccount} defaultValue={a.ledgerAccount} disabled={busy} maxLength={10} onBlur={e => { const v = e.target.value.trim(); if (v && v !== a.ledgerAccount) patch(a.id, { ledgerAccount: v }); }} className={`${field} w-20 font-mono`} />
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-300">{t('bank.sync.from')}
                  <input type="date" value={a.syncFrom ?? ''} disabled={busy} onChange={e => e.target.value && patch(a.id, { syncFrom: e.target.value })} className={field} />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                <span>{t('bank.sync.lastSync')}: {when(a.lastSyncedAt)}</span>
                {s?.validUntil && <span>{t('bank.sync.validUntil')}: {s.validUntil.slice(0, 10)}</span>}
                {ended && <span className="text-amber-300">{t('bank.sync.sessionEnded')}</span>}
                {a.lastError && <span className="text-rose-300">{t('bank.sync.lastError')}: {a.lastError}</span>}
                {s && <button disabled={busy} onClick={() => disconnect(s.id)} className="ml-auto text-rose-300 underline disabled:opacity-50">{t('bank.sync.disconnect')}</button>}
              </div>
            </div>); })}
          {active.length > 0 && <div className="flex flex-wrap items-center gap-3 border-t border-slate-800 pt-3 text-xs text-slate-300">
            <strong>{t('bank.sync.period')}</strong>
            <label className="flex items-center gap-2">{t('bank.sync.periodFrom')}<input type="date" value={period.from} disabled={busy} onChange={e => setPeriod(p => ({ ...p, from: e.target.value }))} className={field} /></label>
            <label className="flex items-center gap-2">{t('bank.sync.periodTo')}<input type="date" value={period.to} min={period.from} disabled={busy} onChange={e => setPeriod(p => ({ ...p, to: e.target.value }))} className={field} /></label>
            <button disabled={busy || !period.from || !period.to || period.from > period.to} onClick={() => syncNow(period)} className="px-3 py-2 rounded-lg border border-slate-700 disabled:opacity-50 hover:bg-slate-800 transition-colors">{t('bank.sync.periodLoad')}</button>
            <span className="basis-full text-slate-400">{t('bank.sync.periodHint')}</span>
          </div>}
        </div>
      </>}
      </div>
    </details>
  );
}
