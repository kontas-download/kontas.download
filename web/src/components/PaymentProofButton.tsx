'use client';
import { useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/client';

// Uploads a statement or screenshot of the personal account or card straight to a purchase paid from own funds (no recognition, no queue).
export function PaymentProofButton({ purchaseId, companyId, onDone, onError, className }: { purchaseId: number; companyId?: number; onDone: () => void; onError: (message: string) => void; className?: string }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true); onError('');
    try {
      const form = new FormData();
      form.append('file', file);
      if (companyId) form.append('companyId', String(companyId));
      const res = await fetch(`/api/purchases/${purchaseId}/payment-proof`, { method: 'POST', body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { onError(body.error || t('common.error')); return; }
      onDone();
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <>
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif" className="hidden" aria-label={t('docs.proofAdd')}
        onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
      <button type="button" disabled={busy} title={t('docs.proofHint')} onClick={() => input.current?.click()}
        className={className ?? 'rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors'}>
        {busy ? t('docs.proofUploading') : t('docs.proofAdd')}
      </button>
    </>
  );
}
