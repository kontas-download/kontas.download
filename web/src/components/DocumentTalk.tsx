'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n/client';
import type { Talk } from '@/lib/approvals';

const button = 'rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors';
const primary = 'rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors';
export const stateTone = (state: string) => state === 'APPROVED' ? 'text-emerald-400' : state === 'REJECTED' ? 'text-rose-300' : 'text-amber-300';

/** Approval steps and comments of one document, with the actions the signed-in person may take now. */
export function DocumentTalk({ companyId, type, id, sum, onChange }: { companyId: number; type: 'SALE' | 'PURCHASE'; id: number; sum: number; onChange?: (talk: Talk) => void }) {
  const { t, lang } = useI18n();
  const [talk, setTalk] = useState<Talk | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/document-comments?type=${type}&id=${id}`, { cache: 'no-store' }).then(async r => { const d = await r.json(); if (cancelled) return; if (r.ok) setTalk(d); else setError(d.error); }).catch(() => {});
    return () => { cancelled = true; };
  }, [type, id]);

  async function act(action: 'comment' | 'approve' | 'reject' | 'restart' | 'delete', commentId?: number) {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/document-comments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, type, id, action, text, sum, commentId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || t('common.error')); return; }
      setTalk(data); if (action !== 'delete') setText('');
      onChange?.(data);
    } catch { setError(t('common.error')); } finally { setBusy(false); }
  }

  const when = (iso: string) => new Date(iso).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' });
  if (!talk) return error ? <p role="alert" className="text-xs text-rose-300">{error}</p> : <p className="text-xs text-slate-400">…</p>;
  return <div className="space-y-3 font-sans text-xs text-slate-200">
    {talk.state && <div className="space-y-1">
      <p className={`font-semibold ${stateTone(talk.state)}`}>{t(`approvals.state_${talk.state}`)}</p>
      <ol className="flex flex-wrap gap-x-4 gap-y-1">{talk.steps.map((s, i) => <li key={s.position}>{i + 1}. {s.name}{s.disabled ? ` (${t('approvals.disabledUser')})` : ''}: <span className={stateTone(s.status)}>{t(`approvals.step_${s.status}`)}</span>{s.decidedAt ? `, ${when(s.decidedAt)}` : ''}</li>)}</ol>
    </div>}
    {talk.comments.length > 0 && <ul className="space-y-2 border-l-2 border-slate-700 pl-3">{talk.comments.map(c => <li key={c.id}>
      <span className="font-semibold">{c.authorName || t('approvals.system')}</span> <span className="text-slate-400">{when(c.createdAt)}</span>
      {c.kind !== 'COMMENT' && <span className={`ml-2 font-semibold ${c.kind === 'RESTARTED' ? 'text-amber-300' : stateTone(c.kind)}`}>{t(c.kind === 'RESTARTED' && !c.authorName ? 'approvals.kind_CHANGED' : `approvals.kind_${c.kind}`)}</span>}
      {c.own && <button type="button" disabled={busy} onClick={() => void act('delete', c.id)} className="ml-2 text-slate-400 underline hover:text-rose-300">{t('common.delete')}</button>}
      {c.text && <p className="whitespace-pre-wrap break-words">{c.text}</p>}
    </li>)}</ul>}
    <label className="block"><span className="text-slate-400">{t(talk.canDecide ? 'approvals.commentOrReason' : 'approvals.comment')}</span>
      <textarea rows={2} maxLength={2000} value={text} onChange={e => setText(e.target.value)} className="mt-1 block w-full max-w-2xl rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
    </label>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {talk.canDecide && <>
        <button type="button" disabled={busy} onClick={() => void act('approve')} className={primary}>{t('approvals.approve')}</button>
        <button type="button" disabled={busy || !text.trim()} title={text.trim() ? undefined : t('approvals.reasonNeeded')} onClick={() => void act('reject')} className={`${button} text-rose-300`}>{t('approvals.reject')}</button>
      </>}
      {talk.state === 'REJECTED' && <button type="button" disabled={busy} onClick={() => void act('restart')} className={primary}>{t('approvals.restart')}</button>}
      <button type="button" disabled={busy || !text.trim()} onClick={() => void act('comment')} className={button}>{t('approvals.addComment')}</button>
    </div>
    <p className="text-slate-500">{t('approvals.internal')}</p>
  </div>;
}
