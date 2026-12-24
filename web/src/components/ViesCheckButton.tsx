'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n/client';
import type { ViesCheck } from '@/lib/vies';

// "Check in VIES" under the VAT code of a counterparty: the last stored answer and a new check of the code typed in the form.
export function ViesCheckButton({ vatCode, onFill }: { vatCode: string; onFill: (v: { name: string | null; address: string | null }) => void }) {
  const { t } = useI18n();
  const code = vatCode.replace(/\s+/g, '').toUpperCase();
  const [state, setState] = useState<{ code: string; check: ViesCheck | null; error: string }>({ code: '', check: null, error: '' });
  const [busy, setBusy] = useState(false);
  const usable = /^[A-Z]{2}[A-Z0-9+*]{2,12}$/.test(code);

  useEffect(() => {
    if (!usable) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const data = await (await fetch(`/api/vies?vatCode=${encodeURIComponent(code)}`)).json();
        if (live) setState({ code, check: data.checks?.[0] ?? null, error: '' });
      } catch { /* the stored answer is only a hint */ }
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [code, usable]);

  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/vies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vatCode: code }) });
      const data = await res.json();
      setState(s => res.ok ? { code, check: data.check, error: '' } : { code, check: s.code === code ? s.check : null, error: data.error || t('common.error') });
    } catch { setState({ code, check: null, error: t('common.error') }); }
    setBusy(false);
  };

  if (!usable) return null;
  const { check, error } = state.code === code ? state : { check: null, error: '' };
  return (
    <div className="mt-2 text-xs text-slate-400">
      <button type="button" onClick={run} disabled={busy} className="text-emerald-400 hover:text-emerald-300 underline disabled:opacity-50">{busy ? t('clients.viesBusy') : t('clients.viesCheck')}</button>
      {error && <p className="mt-1 text-rose-400">{error}</p>}
      {check && <div className="mt-1 space-y-0.5">
        <p className={check.valid ? 'text-emerald-300' : 'text-rose-400'}>{t(check.valid ? 'clients.viesValid' : 'clients.viesInvalid', { date: new Date(check.checkedAt).toLocaleDateString('lt-LT', { timeZone: 'Europe/Vilnius' }) })}</p>
        {(check.name || check.address) && <p className="whitespace-pre-line break-words">{[check.name, check.address].filter(Boolean).join('\n')}</p>}
        {check.consultationNumber && <p className="break-all">{t('clients.viesNumber', { number: check.consultationNumber })}</p>}
        {(check.name || check.address) && <button type="button" onClick={() => onFill({ name: check.name, address: check.address })} className="underline hover:text-slate-200">{t('clients.viesFill')}</button>}
      </div>}
    </div>
  );
}
