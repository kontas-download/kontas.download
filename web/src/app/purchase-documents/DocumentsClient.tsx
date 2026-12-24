'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { todayVilnius } from '@/lib/dates';
import { FileCheck2 } from '@/components/icons';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';
import { askConfirm } from '@/components/ConfirmHost';
import { waitingIds } from '@/lib/review-queue';
import { groupQueueByBatch, pluralCategory } from '@/lib/document-queue-groups';
import { Paperclip } from '@/components/icons';

export interface DocumentRow {
  id: number; fileName: string; mimeType: string; source: 'UPLOAD' | 'EMAIL'; sender: string | null; receivedAt: string; status: string; error: string | null; purchaseId: number | null; costEur?: number | null; pairNote?: string | null; pairedReceipt?: { id: number; fileName: string } | null; batchId?: string | null; pairedWithId?: number | null; recognizing?: boolean; originalSender?: string | null;
  children?: { id: number; fileName: string; role: string }[];
  pair?: { kind: 'INVOICE' | 'RECEIPT'; other: { id: number; fileName: string; number?: string | null } } | null;
  summary: { supplier: string | null; number: string | null; issueDate: string | null; gross: number | null; currency?: string; docKind: string } | null;
}
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/xml,text/xml,.xml';
const STATUS_STYLE: Record<string, string> = {
  NEW: 'bg-sky-950 text-sky-300 border-sky-800', EXTRACTED: 'bg-amber-950 text-amber-300 border-amber-800', FAILED: 'bg-rose-950 text-rose-300 border-rose-800',
  CONFIRMED: 'bg-emerald-950 text-emerald-300 border-emerald-800', REJECTED: 'bg-slate-800 text-slate-300 border-slate-700',
};
interface RefusedRow { id: number; sender: string | null; subject: string | null; receivedAt: string; canAllow: boolean }
const FILTERS = ['AWAITING', 'ALL', 'CONFIRMED', 'REJECTED'] as const;
const OPEN = ['NEW', 'EXTRACTED', 'FAILED'];

// Inbox of received purchase documents: upload (file picker, drag and drop, phone camera), automatic recognition and the per-row actions.
export function DocumentsClient({ companyId, recognitionReady, limitReached = false, shareErrors = [] }: { companyId: number; recognitionReady: boolean; limitReached?: boolean; shareErrors?: string[] }) {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<DocumentRow[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('AWAITING');
  const [loading, setLoading] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>(shareErrors);
  const [busyId, setBusyId] = useState<number | null>(null);
  // Documents whose recognition this page started (shown at once, before the next list load reports it).
  const [runningIds, setRunningIds] = useState<number[]>([]);
  const [refused, setRefused] = useState<RefusedRow[]>([]);
  const [allowedNote, setAllowedNote] = useState('');
  const [checkingMail, setCheckingMail] = useState(false);
  const today = todayVilnius();
  const [archiveFrom, setArchiveFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [archiveTo, setArchiveTo] = useState(today);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const money = (n: number) => n.toLocaleString(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = (iso: string) => new Date(iso).toLocaleString(LOCALES[lang], { dateStyle: 'short', timeStyle: 'short' });

  const load = useCallback(async () => {
    const res = await fetch('/api/purchase-documents', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (res.ok) setRows(data.documents);
    setLoading(false);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load
  useEffect(() => { load(); }, [load]);
  // Messages refused only because their sender is not accepted (never the ones that failed the forgery check).
  const loadRefused = useCallback(async () => {
    const res = await fetch('/api/settings/document-inbox/log', { cache: 'no-store' }).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => []) : [];
    if (Array.isArray(data)) setRefused((data as RefusedRow[]).filter(r => r.canAllow).slice(0, 10));
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load
  useEffect(() => { void loadRefused(); }, [loadRefused]);
  async function allowSender(address: string) {
    setErrors([]); setAllowedNote('');
    const res = await fetch('/api/settings/document-inbox/allow-sender', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErrors([data.error || t('common.error')]); return; }
    setAllowedNote(t('docs.inboxSenderAllowed', { address }));
    setRefused(rows => rows.filter(r => r.sender !== address));
  }

  // "Tikrinti pasta dabar": reads the company's mailbox at once instead of waiting for the scheduled check.
  async function checkMailNow() {
    setCheckingMail(true); setErrors([]); setAllowedNote('');
    try {
      const res = await fetch('/api/settings/document-inbox/poll', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrors([data.error || t('common.error')]); return; }
      setAllowedNote(t('docs.inboxPolled', { messages: Number(data.messages ?? 0), imported: Number(data.imported ?? 0), skipped: Number(data.skipped ?? 0) }));
      await load(); await loadRefused();
    } finally { setCheckingMail(false); }
  }

  // While any document is being recognized (here, by mail intake or in another tab) the list is reloaded every 5 s.
  const anyRecognizing = rows.some(r => r.recognizing);
  useEffect(() => {
    if (!anyRecognizing) return;
    const timer = setInterval(() => { void load(); }, 5000);
    return () => clearInterval(timer);
  }, [anyRecognizing, load]);

  // Returns a failure text or null.
  async function recognize(id: number): Promise<string | null> {
    setRunningIds(ids => [...ids, id]);
    try {
      const res = await fetch(`/api/purchase-documents/${id}/recognize`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return data.error || t('common.error');
      return data.document?.status === 'FAILED' ? data.document.error || t('docs.recognizeFailed') : null;
    } finally { setRunningIds(ids => ids.filter(x => x !== id)); }
  }

  async function upload(files: File[]) {
    if (!files.length) return;
    setErrors([]);
    const problems: string[] = [];
    // Files chosen together are one batch, so an invoice and its receipt can be paired.
    const batchId = files.length > 1 ? `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}` : null;
    for (const file of files) {
      const uploading = t('docs.uploading', { name: file.name });
      const recognizing = t('docs.recognizing', { name: file.name });
      setProgress(p => [...p, uploading]);
      const body = new FormData();
      body.append('file', file);
      body.append('companyId', String(companyId));
      if (batchId) body.append('batchId', batchId);
      const res = await fetch('/api/purchase-documents', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        problems.push(`${file.name}: ${data.error || t('common.error')}`);
        setProgress(p => p.filter(x => x !== uploading));
        continue;
      }
      // An XML e-invoice is read from the file itself: no recognition.
      if (recognitionReady && data.document.mimeType !== 'application/xml') {
        setProgress(p => p.map(x => (x === uploading ? recognizing : x)));
        const failure = await recognize(data.document.id);
        if (failure) problems.push(`${file.name}: ${failure}`);
      }
      setProgress(p => p.filter(x => x !== uploading && x !== recognizing));
      await load();
    }
    setErrors(problems);
  }

  async function act(row: DocumentRow, action: 'recognize' | 'reject' | 'delete') {
    if (action === 'delete' && !await askConfirm(t('docs.confirmDelete', { name: row.fileName }))) return;
    if (action === 'reject' && !await askConfirm(t('docs.confirmReject', { name: row.fileName }))) return;
    setBusyId(row.id); setErrors([]);
    try {
      if (action === 'recognize') {
        const failure = await recognize(row.id);
        if (failure) setErrors([`${row.fileName}: ${failure}`]);
      } else {
        const res = await fetch(`/api/purchase-documents/${row.id}${action === 'reject' ? '/reject' : ''}`, { method: action === 'reject' ? 'POST' : 'DELETE' });
        if (!res.ok) setErrors([`${row.fileName}: ${(await res.json().catch(() => ({}))).error || t('common.error')}`]);
      }
      await load();
    } finally { setBusyId(null); }
  }

  // Open documents that are not paired with anything; those of one batch are shown as a group.
  const isFree = (r: DocumentRow) => OPEN.includes(r.status) && !r.pairedReceipt && !r.pairedWithId;
  const batchMembers = (r: DocumentRow) => (r.batchId ? rows.filter(x => x.batchId === r.batchId && isFree(x)) : []);
  const [pairDialog, setPairDialog] = useState<{ row: DocumentRow; candidates: DocumentRow[]; sameMail: Set<number> } | null>(null);
  const [childRole, setChildRole] = useState<'PAYMENT_RECEIPT' | 'ATTACHMENT'>('PAYMENT_RECEIPT');
  const [otherId, setOtherId] = useState<number | null>(null);
  const [thisIsMain, setThisIsMain] = useState(true);
  // One pairing dialog: documents of the same e-mail come first (and are marked), then every other open document.
  function openPair(row: DocumentRow) {
    const sameMail = new Set(batchMembers(row).filter(x => x.id !== row.id).map(x => x.id));
    const others = rows.filter(x => x.id !== row.id && isFree(x));
    const candidates = [...others.filter(x => sameMail.has(x.id)), ...others.filter(x => !sameMail.has(x.id))];
    setOtherId(candidates.length === 1 ? candidates[0].id : null); setThisIsMain(true); setChildRole('PAYMENT_RECEIPT'); setPairDialog({ row, candidates, sameMail });
  }
  async function confirmPair() {
    if (!pairDialog || !otherId) return;
    setBusyId(pairDialog.row.id); setErrors([]);
    try {
      const res = await fetch(`/api/purchase-documents/${pairDialog.row.id}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(thisIsMain ? { receiptId: otherId, role: childRole } : { invoiceId: otherId, role: childRole }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrors([data.error || t('common.error')]); return; }
      setPairDialog(null); await load();
    } finally { setBusyId(null); }
  }
  const oldestWaiting = waitingIds(rows)[0];
  const visible = rows.filter(r => filter === 'ALL' || (filter === 'AWAITING' ? OPEN.includes(r.status) : r.status === filter));
  // Documents of one e-mail (same batchId) form a block; the others are ordinary rows.
  const items = groupQueueByBatch(visible);
  const count = (kind: 'purchaseCount' | 'fileCount', n: number) => t(`docs.${kind}_${pluralCategory(n, LOCALES[lang])}`, { n });
  const btn = 'rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors';

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><FileCheck2 className="w-6 h-6 mt-0.5 shrink-0 sm:mt-0 text-emerald-400" aria-hidden />{t('docs.title')}</h1>
          <p className="text-sm text-slate-400 max-w-3xl">{t('docs.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={checkMailNow} disabled={checkingMail} className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-950 disabled:opacity-50">{checkingMail ? t('docs.checkingMail') : t('docs.checkMailNow')}</button>
          {oldestWaiting && <Link href={`/purchase-documents/${oldestWaiting}`} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors">{t('docs.reviewQueue')}</Link>}
          <Link href="/help/document-recognition" className="text-sm font-semibold text-emerald-300 underline">{t('docs.helpLink')}</Link>
          <Link href="/purchase-documents/rules" className="text-sm font-semibold text-emerald-300 underline">{t('docs.rulesLink')}</Link>
          <Link href="/purchases/reimbursements" className="text-sm font-semibold text-emerald-300 underline">{t('docs.reimbursementsLink')}</Link>
        </div>
      </div>

      {!recognitionReady && (
        <div role="note" className="rounded-xl border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">
          {t('docs.notReady')} {t('docs.notReadyPair')} <Link href="/settings/api" className="font-semibold underline">{t('docs.notReadyLink')}</Link>
        </div>
      )}

      {recognitionReady && limitReached && (
        <div role="alert" className="rounded-xl border border-amber-700 bg-amber-950/40 p-3 text-sm font-semibold text-amber-200">{t('docs.limitBanner')}</div>
      )}

      <div
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); upload(Array.from(e.dataTransfer.files)); }}
        className={`rounded-xl border-2 border-dashed p-6 text-center space-y-3 transition-colors ${dragging ? 'border-emerald-500 bg-emerald-950/20' : 'border-slate-700 bg-slate-900'}`}
      >
        <p className="text-sm text-slate-200">{t('docs.dropHint')}</p>
        <p className="text-xs text-slate-400">{t('docs.formats')}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => fileInput.current?.click()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors">{t('docs.chooseFiles')}</button>
          <button type="button" onClick={() => cameraInput.current?.click()} className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-800 transition-colors">{t('docs.takePhoto')}</button>
        </div>
        <input aria-label={t('docs.chooseFiles')} ref={fileInput} type="file" multiple accept={ACCEPT} className="hidden" onChange={e => { upload(Array.from(e.target.files || [])); e.target.value = ''; }} />
        <input aria-label={t('docs.takePhoto')} ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { upload(Array.from(e.target.files || [])); e.target.value = ''; }} />
        {progress.length > 0 && <ul aria-live="polite" className="text-xs text-slate-300 space-y-0.5">{progress.map(p => <li key={p}>{p}</li>)}</ul>}
      </div>

      {errors.length > 0 && <ul role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200 space-y-1">{errors.map(e => <li key={e}>{e}</li>)}</ul>}

      <div className="flex flex-wrap gap-2" role="tablist">
        {FILTERS.map(f => <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${filter === f ? 'bg-emerald-600 text-white' : 'border border-slate-700 text-slate-300 hover:bg-slate-800'}`}>{t(`docs.filter_${f}`)}</button>)}
        <ExcelButton file="gauti_dokumentai" disabled={!visible.length} className="ml-auto" sheets={() => [{ name: t('docs.navTitle'), rows: visible.map(r => ({ ...r, status: t(`docs.status_${r.status}`), received: todayVilnius(new Date(r.receivedAt)), source: t(r.source === 'EMAIL' ? 'docs.sourceEmail' : 'docs.sourceUpload'), supplier: r.summary?.supplier, number: r.summary?.number, issueDate: r.summary?.issueDate, gross: r.summary?.gross, currency: r.summary ? r.summary.currency || 'EUR' : '' })),
          columns: [{ header: t('docs.colStatus'), key: 'status' }, { header: t('docs.colReceived'), key: 'received' }, { header: t('docs.colSource'), key: 'source' }, { header: t('docs.excelSender'), key: 'sender' }, { header: t('docs.colFile'), key: 'fileName' }, { header: t('docs.colSupplier'), key: 'supplier' }, { header: t('ledger.docNo'), key: 'number' }, { header: t('common.date'), key: 'issueDate' }, { header: t('docs.colTotal'), key: 'gross', money: true }, { header: t('docs.excelCurrency'), key: 'currency' }] }]} />
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <table className="cards w-full text-left text-xs text-slate-200">
          <thead className="bg-slate-950/80 text-xs text-slate-400 border-b border-slate-800">
            <tr>
              <th className="p-3">{t('docs.colStatus')}</th><th className="p-3">{t('docs.colReceived')}</th><th className="p-3">{t('docs.colSource')}</th><th className="p-3">{t('docs.colFile')}</th>
              <th className="p-3">{t('docs.colSupplier')}</th><th className="p-3 text-right">{t('docs.colTotal')}</th><th className="p-3 text-right">{t('docs.colCost')}</th><th className="p-3 text-center">{t('docs.colActions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {items.map(item => (
              <Fragment key={item.kind === 'single' ? item.row.id : item.batchId}>
              {item.kind === 'batch' && (
                <tr className="bg-slate-950/60">
                  <td colSpan={8} data-wide="" className="p-3 text-xs text-slate-300">
                    <span className="font-bold text-white">{t('docs.mailBlockTitle', { purchases: count('purchaseCount', item.purchases), files: count('fileCount', item.files) })}</span>
                    {item.sender && <span className="ml-2 text-slate-400">{t('docs.mailBlockFrom', { sender: item.sender })}</span>}
                    <span className="ml-2 text-slate-400">{t('docs.mailBlockReceived', { time: when(item.receivedAt) })}</span>
                  </td>
                </tr>
              )}
              {(item.kind === 'single' ? [item.row] : item.rows).map(r => {
              const group = batchMembers(r);
              const grouped = group.length > 1;
              const running = Boolean(r.recognizing) || runningIds.includes(r.id);
              const kids = item.kind === 'batch' ? r.children ?? [] : [];
              return (
              <Fragment key={r.id}>
              <tr className={`hover:bg-slate-800/40 ${grouped ? 'bg-amber-950/10' : ''}`}>
                <td className={`p-3 ${grouped ? 'border-l-4 border-l-amber-600' : ''}`}>
                  {running
                    ? <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-800 bg-sky-950 px-2 py-0.5 text-xs font-bold text-sky-300" role="status"><span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-sky-300 border-t-transparent" aria-hidden="true" />{t('docs.recognizingShort')}</span>
                    : <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-bold ${STATUS_STYLE[r.status] || ''}`}>{t(`docs.status_${r.status}`)}</span>}
                  {!running && r.error && <div className="mt-1 max-w-[220px] text-xs text-rose-300">{r.error}</div>}
                </td>
                <td className="p-3 whitespace-nowrap">{when(r.receivedAt)}</td>
                <td className="p-3">{r.source === 'EMAIL' ? <>{t('docs.sourceEmail')}{r.sender && <div className="text-xs text-slate-400 truncate max-w-[180px]" title={r.sender}>{r.sender}</div>}</> : t('docs.sourceUpload')}</td>
                <td className="p-3 max-w-[200px]">
                  <div className="truncate" title={r.fileName}>{r.fileName}</div>
                  {r.pair?.kind === 'INVOICE' && !kids.length && <Link href={`/purchase-documents/${r.pair.other.id}`} className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-800 bg-emerald-950 px-2 py-0.5 text-xs font-bold text-emerald-300 hover:bg-emerald-900" title={t('docs.pairUnitTitle', { file: r.pair.other.fileName })} aria-label={t('docs.pairUnitTitle', { file: r.pair.other.fileName })}><Paperclip className="h-3 w-3 shrink-0" /><span className="shrink-0">{t('docs.pairUnitBadge')}</span><span className="truncate font-normal text-emerald-200/80">{r.pair.other.fileName}</span></Link>}
                  {r.pair?.kind === 'RECEIPT' && <Link href={`/purchase-documents/${r.pair.other.id}`} className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-800 bg-emerald-950 px-2 py-0.5 text-xs font-bold text-emerald-300 hover:bg-emerald-900" title={r.pair.other.fileName}><Paperclip className="h-3 w-3 shrink-0" /><span className="truncate">{t('docs.pairReceiptOf', { invoice: r.pair.other.number || r.pair.other.fileName })}</span></Link>}
                  {r.pairNote && <div className="mt-1 whitespace-normal text-xs text-amber-300">{r.pairNote}</div>}
                  {grouped && item.kind !== 'batch' && <div className="mt-1 whitespace-normal text-xs text-amber-300"><span className="inline-block rounded-full border border-amber-700 bg-amber-950 px-2 py-0.5 text-xs font-bold">{t('docs.batchGroup', { n: group.length })}</span> {t('docs.batchHint')}</div>}
                </td>
                <td className="p-3">{r.summary ? <>{r.summary.supplier || '—'}<div className="text-xs text-slate-400">{[r.summary.number, r.summary.issueDate].filter(Boolean).join(' · ')}</div></> : <span className="text-slate-500">—</span>}</td>
                <td className="p-3 text-right font-mono">{r.summary?.gross != null ? `${money(r.summary.gross)} ${r.summary.currency && r.summary.currency !== 'EUR' ? r.summary.currency : '€'}` : '—'}</td>
                <td className="p-3 text-right font-mono text-slate-400" title={t('docs.colCost')}>{r.costEur ? `${r.costEur.toLocaleString(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €` : '—'}</td>
                <td className="p-3">
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {OPEN.includes(r.status) && <Link href={`/purchase-documents/${r.id}`} className={`${btn} bg-emerald-700 border-emerald-600 text-white hover:bg-emerald-600`}>{t('docs.review')}</Link>}
                    {OPEN.includes(r.status) && recognitionReady && r.mimeType !== 'application/xml' && <button disabled={busyId === r.id || running} onClick={() => act(r, 'recognize')} className={btn}>{running ? t('docs.recognizingShort') : r.status === 'EXTRACTED' ? t('docs.recognizeAgain') : t('docs.recognize')}</button>}
                    {isFree(r) && <button disabled={busyId === r.id} onClick={() => openPair(r)} className={grouped ? `${btn} border-amber-600 text-amber-200` : btn}>{t('docs.pairWith')}</button>}
                    {OPEN.includes(r.status) && <button disabled={busyId === r.id} onClick={() => act(r, 'reject')} className={btn}>{t('docs.reject')}</button>}
                    {r.status !== 'CONFIRMED' && <button disabled={busyId === r.id} onClick={() => act(r, 'delete')} className={`${btn} text-rose-300`}>{t('docs.delete')}</button>}
                    <a href={`/api/purchase-documents/${r.id}/file`} target="_blank" rel="noreferrer" className={btn}>{t('docs.original')}</a>
                    {r.status === 'CONFIRMED' && r.purchaseId && <Link href="/purchases" className={btn}>{t('docs.openPurchase')}</Link>}
                  </div>
                </td>
              </tr>
              {kids.map(c => (
                <tr key={`c${c.id}`} className="bg-slate-950/30">
                  <td colSpan={8} data-wide="" className="py-2 pl-10 pr-3">
                    <div className="flex flex-wrap items-center gap-2 border-l-2 border-emerald-800 pl-3">
                      <span className="inline-block rounded-full border border-emerald-800 bg-emerald-950 px-2 py-0.5 text-xs font-bold text-emerald-300">{t(c.role === 'ATTACHMENT' ? 'docs.roleAttachment' : 'docs.pairRoleReceipt')}</span>
                      <span className="min-w-0 max-w-full truncate" title={c.fileName}>{c.fileName}</span>
                      <Link href={`/purchase-documents/${c.id}`} className={btn}>{t('docs.review')}</Link>
                      <a href={`/api/purchase-documents/${c.id}/file`} target="_blank" rel="noreferrer" className={btn}>{t('docs.original')}</a>
                    </div>
                  </td>
                </tr>
              ))}
              </Fragment>
              );
            })}
              </Fragment>
            ))}
            {!visible.length && <tr><td colSpan={8} className="p-8 text-center text-slate-400">{loading ? t('common.loading') : t('docs.empty')}</td></tr>}
          </tbody>
        </table>
      </div>
      {pairDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setPairDialog(null)}>
          <div role="dialog" aria-modal="true" aria-label={t('docs.pairDialogTitle')} onClick={e => e.stopPropagation()} className="max-h-[90vh] w-full max-w-xl space-y-3 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-5 text-sm text-slate-200">
            <h2 className="text-lg font-bold text-white">{t('docs.pairDialogTitle')}</h2>
            <p className="text-slate-400">{t('docs.pairDialogIntro')}</p>
            {[pairDialog.row, ...pairDialog.candidates.filter(c => c.id === otherId)].map(d => (
              <div key={d.id} className="flex items-center gap-3 rounded-lg border border-slate-800 p-2">
                {d.mimeType.startsWith('image/') && d.mimeType !== 'image/heic' && d.mimeType !== 'image/heif'
                  // eslint-disable-next-line @next/next/no-img-element -- small preview of a stored original
                  ? <img src={`/api/purchase-documents/${d.id}/file`} alt="" className="h-14 w-14 rounded object-cover" />
                  : <span className="flex h-14 w-14 items-center justify-center rounded bg-slate-800 text-xs font-bold text-slate-400">{d.mimeType === 'application/pdf' ? 'PDF' : 'FILE'}</span>}
                <span className="min-w-0 flex-1 truncate" title={d.fileName}>{d.fileName}</span>
                <a href={`/api/purchase-documents/${d.id}/file`} target="_blank" rel="noreferrer" className={btn}>{t('docs.pairOpenFile')}</a>
              </div>
            ))}
            {pairDialog.candidates.length === 0 && <p className="text-amber-300">{t('docs.pairNoOthers')}</p>}
            {pairDialog.candidates.length > 0 && (
              <fieldset className="space-y-1">
                <legend className="font-semibold text-white">{t('docs.pairPickOther')}</legend>
                {pairDialog.candidates.map(c => <label key={c.id} className="flex items-center gap-2"><input type="radio" name="pair-other" checked={otherId === c.id} onChange={() => setOtherId(c.id)} /> <span className="truncate">{c.fileName}</span>{pairDialog.sameMail.has(c.id) && <span className="shrink-0 rounded-full border border-amber-700 bg-amber-950 px-2 py-0.5 text-xs font-bold text-amber-200">{t('docs.pairSameMail')}</span>}</label>)}
              </fieldset>
            )}
            {otherId && (
              <fieldset className="space-y-1">
                <legend className="font-semibold text-white">{t('docs.pairMainLegend')}</legend>
                <label className="flex items-start gap-2"><input type="radio" name="pair-main" className="mt-1" checked={thisIsMain} onChange={() => setThisIsMain(true)} /> <span>{pairDialog.row.fileName}</span></label>
                <label className="flex items-start gap-2"><input type="radio" name="pair-main" className="mt-1" checked={!thisIsMain} onChange={() => setThisIsMain(false)} /> <span>{pairDialog.candidates.find(c => c.id === otherId)?.fileName ?? ''}</span></label>
              </fieldset>
            )}
            {otherId && (
              <fieldset className="space-y-1">
                <legend className="font-semibold text-white">{t('docs.pairChildLegend', { file: thisIsMain ? pairDialog.candidates.find(c => c.id === otherId)?.fileName ?? '' : pairDialog.row.fileName })}</legend>
                <label className="flex items-center gap-2"><input type="radio" name="pair-role" checked={childRole === 'PAYMENT_RECEIPT'} onChange={() => setChildRole('PAYMENT_RECEIPT')} /> {t('docs.pairRoleReceipt')}</label>
                <label className="flex items-center gap-2"><input type="radio" name="pair-role" checked={childRole === 'ATTACHMENT'} onChange={() => setChildRole('ATTACHMENT')} /> {t('docs.pairRoleAttachmentHint')}</label>
              </fieldset>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPairDialog(null)} className={btn}>{t('docs.pairCancel')}</button>
              <button type="button" disabled={!otherId || busyId === pairDialog.row.id} onClick={() => { void confirmPair(); }} className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors">{t('docs.pairConfirmBtn')}</button>
            </div>
          </div>
        </div>
      )}
      {allowedNote && <p role="status" className="rounded-xl border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-200">{allowedNote}</p>}
      {refused.length > 0 && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-2" aria-label={t('docs.inboxSkippedTitle')}>
          <h2 className="font-bold text-white">{t('docs.inboxSkippedTitle')}</h2>
          <p className="text-sm text-slate-400">{t('docs.inboxSkippedHint')}</p>
          <ul className="divide-y divide-slate-800 text-xs text-slate-300">
            {refused.map(r => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-1.5">
                <span className="whitespace-nowrap text-slate-400">{when(r.receivedAt)}</span>
                <span className="break-all font-semibold">{r.sender}</span>
                {r.subject && <span className="max-w-[260px] truncate text-slate-500" title={r.subject}>{r.subject}</span>}
                <button type="button" onClick={() => { void allowSender(r.sender as string); }} className={`${btn} ml-auto`}>{t('docs.inboxAllowSender')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-3" aria-label={t('docs.archiveTitle')}>
        <h2 className="font-bold text-white">{t('docs.archiveTitle')}</h2>
        <p className="text-sm text-slate-400 max-w-3xl">{t('docs.archiveIntro')}</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-medium text-slate-400">{t('docs.archiveFrom')}
            <input type="date" value={archiveFrom} onChange={e => setArchiveFrom(e.target.value)} className="mt-1 block h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none" />
          </label>
          <label className="text-xs font-medium text-slate-400">{t('docs.archiveTo')}
            <input type="date" value={archiveTo} onChange={e => setArchiveTo(e.target.value)} className="mt-1 block h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none" />
          </label>
          {archiveFrom && archiveTo && archiveFrom <= archiveTo
            ? <a href={`/api/purchase-documents/archive?from=${encodeURIComponent(archiveFrom)}&to=${encodeURIComponent(archiveTo)}`} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors">{t('docs.archiveDownload')}</a>
            : <span className="text-xs text-amber-300">{t('docs.archiveBadPeriod')}</span>}
        </div>
      </section>
    </div>
  );
}
