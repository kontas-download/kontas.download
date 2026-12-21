'use client';

import React, { useState } from 'react';
import { X } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { cents, exchangeFee, FEE_ACCOUNT, GAIN_ACCOUNT, LOSS_ACCOUNT } from '@/lib/bank-remainder-split';

interface Row { id: number; foreignRemainder: number; notes?: string | null; clientName?: string | null }

// Splits the remainder of a card line paid in a foreign currency into the bank fee (read from the line) and the exchange-rate difference (the rest).
export function BankRemainderDialog({ row, accountNames, onClose, onSaved }: { row: Row; accountNames: Map<string, string>; onClose: () => void; onSaved: (transaction: unknown) => void }) {
  const { t, lang } = useI18n();
  const [fee, setFee] = useState(exchangeFee(row.notes).toFixed(2));
  const [feeAccount, setFeeAccount] = useState(FEE_ACCOUNT);
  const [ownAccount, setOwnAccount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const feeValue = Number(fee.replace(',', '.'));
  const valid = fee.trim() !== '' && Number.isFinite(feeValue) && feeValue >= 0;
  const difference = valid ? (cents(row.foreignRemainder) - cents(feeValue)) / 100 : 0;
  const differenceAccount = ownAccount ?? (difference < 0 ? GAIN_ACCOUNT : LOSS_ACCOUNT);
  const input = 'w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500';

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = await fetch(`/api/bank/${row.id}/remainder`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fee: cents(feeValue) / 100, feeAccount, differenceAccount }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onSaved(data.transaction);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
      <form onSubmit={save} role="dialog" aria-modal="true" aria-label={t('bank.rem.title')} className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl text-slate-100 space-y-4 text-xs">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <h3 className="text-lg font-bold text-white">{t('bank.rem.title')}: {formatMoney(lang, row.foreignRemainder)}</h3>
          <button type="button" onClick={onClose} aria-label={t('bank.cancel')} className="p-1 rounded-lg text-slate-400 hover:bg-slate-800"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-slate-400">{t('bank.rem.hint')}</p>
        {row.notes && <p className="break-words rounded-lg bg-slate-950 p-2 font-mono text-slate-400">{row.notes}</p>}
        {error && <div role="alert" className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400">{error}</div>}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="rem-fee" className="block text-slate-300 font-semibold mb-1">{t('bank.rem.fee')}</label>
            <input id="rem-fee" inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} className={input} />
          </div>
          <div>
            <label htmlFor="rem-fee-account" className="block text-slate-300 font-semibold mb-1">{t('bank.rem.account')}</label>
            <input id="rem-fee-account" list="sug-accounts" value={feeAccount} onChange={e => setFeeAccount(e.target.value)} className={input} />
            <p className="mt-1 text-slate-400">{accountNames.get(feeAccount)}</p>
          </div>
          <div>
            <span className="block text-slate-300 font-semibold mb-1">{t(difference < 0 ? 'bank.rem.gain' : 'bank.rem.loss')}</span>
            <div className="px-3 py-2 text-sm font-mono">{formatMoney(lang, Math.abs(difference))}</div>
          </div>
          <div>
            <label htmlFor="rem-diff-account" className="block text-slate-300 font-semibold mb-1">{t('bank.rem.account')}</label>
            <input id="rem-diff-account" list="sug-accounts" value={differenceAccount} onChange={e => setOwnAccount(e.target.value)} className={input} />
            <p className="mt-1 text-slate-400">{accountNames.get(differenceAccount)}</p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 rounded-lg">{t('bank.cancel')}</button>
          <button type="submit" disabled={busy || !valid} className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg disabled:opacity-50 transition-colors">{t('bank.rem.save')}</button>
        </div>
      </form>
    </div>
  );
}
