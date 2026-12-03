'use client';
import { formatMoney } from '@/lib/i18n/translate';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n/client';

interface Suggestion { bankTransactionId: number; kind: 'SALE' | 'PURCHASE'; documentId: number; label: string; amount: number; confidence: 'high' | 'medium'; reasons: string[]; }

// Suggested links between bank payments and documents; nothing is linked without a click.
export function BankPaymentsPanel({ onChange }: { onChange?: () => void } = {}) {
  const { t, lang } = useI18n();
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function call(url: string, init?: RequestInit) {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  async function loadSuggestions() {
    setBusy(true); setMessage('');
    try {
      const { ok, data } = await call('/api/bank/matches');
      if (ok) setSuggestions(data.suggestions); else setMessage(data.error || t('bank.pnl.suggestionsFailed'));
    } finally { setBusy(false); }
  }
  async function apply(s: Suggestion) {
    const { ok, data } = await call('/api/bank/allocations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bankTransactionId: s.bankTransactionId, kind: s.kind, documentId: s.documentId, amount: s.amount }) });
    if (ok) { setSuggestions((suggestions || []).filter(x => x !== s)); onChange?.(); } else setMessage(data.error || t('bank.pnl.linkFailed'));
  }
  async function applyHigh() {
    setBusy(true);
    try {
      const { ok, data } = await call('/api/bank/matches', { method: 'POST' });
      if (ok) { await loadSuggestions(); setMessage(t('bank.pnl.linked', { count: data.applied })); onChange?.(); } else setMessage(data.error || t('bank.pnl.linkFailed'));
    } finally { setBusy(false); }
  }
  const high = (suggestions || []).filter(s => s.confidence === 'high').length;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4 text-sm text-slate-200">
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={loadSuggestions} className="px-3 py-2 rounded-lg border border-slate-700 disabled:opacity-50 hover:bg-slate-800 transition-colors">{t('bank.pnl.findMatches')}</button>
        <span className="text-slate-400">{t('bank.pnl.findHint')}</span>
      </div>
      {message && <div className="rounded-lg border border-emerald-700 bg-emerald-950/30 p-2 text-emerald-200">{message}</div>}
      {suggestions && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <strong>{t('bank.pnl.suggestions', { count: suggestions.length })}</strong>
            {high > 0 && <button disabled={busy} onClick={applyHigh} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors">{t('bank.pnl.applyHigh', { count: high })}</button>}
          </div>
          {suggestions.length === 0 && <div className="text-slate-400">{t('bank.pnl.noMatches')}</div>}
          {suggestions.map(s => (
            <div key={`${s.bankTransactionId}-${s.documentId}`} className="flex items-center justify-between gap-3 border-t border-slate-800 py-1.5">
              <div>
                <span className="font-mono">#{s.bankTransactionId}</span> → {s.kind === 'SALE' ? t('bank.pnl.kindSale') : t('bank.pnl.kindPurchase')} <strong>{s.label}</strong> · {formatMoney(lang, s.amount)}
                <span className={s.confidence === 'high' ? 'ml-2 text-emerald-400' : 'ml-2 text-amber-400'}>{s.confidence === 'high' ? t('bank.pnl.reliable') : t('bank.pnl.verify')}</span>
                <div className="text-xs text-slate-400">{s.reasons.join('; ')}</div>
              </div>
              <button onClick={() => apply(s)} className="px-2 py-1 rounded-lg border border-slate-700 text-xs hover:bg-slate-800 transition-colors">{t('bank.pnl.confirm')}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
