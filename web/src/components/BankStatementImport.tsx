'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n/client';

interface Statement { iban: string; opening: number | null; closing: number | null; entries: number; reconciled: boolean | null; }
interface Preview { overlap?: number; inserted?: number; committed?: boolean; format?: string; statements?: Statement[]; warnings?: string[]; ambiguousDirection?: boolean; error?: string; errors?: string[]; total: number; new: number; duplicates: number; incoming: number; outgoing: number; preview: { date: string; sum: number; clientName: string; details: string }[]; }

// Baltic banks export CSV in windows-1257; read as UTF-8 it would lose the Lithuanian letters.
async function readText(file: File) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1257').decode(bytes); }
}

const FORMATS: Record<string, string> = { swedbank: 'Swedbank CSV', 'camt.053': 'camt.053 XML', mt940: 'MT940', csv: 'CSV' };

// Statement import from a file: check first, then import. Folded, because most statements arrive through the bank synchronization.
export function BankStatementImport({ onImported }: { onImported?: () => void } = {}) {
  const t = useT();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [account, setAccount] = useState('Bank');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [ackDirection, setAckDirection] = useState(false);
  const [ackOverlap, setAckOverlap] = useState(false);

  const [ibans, setIbans] = useState<string[]>([]);
  // A CSV statement does not name its account: offer the connected ones, the synchronized account first.
  useEffect(() => {
    fetch('/api/bank/connect/enablebanking/accounts').then(r => r.ok ? r.json() : null).then(d => {
      const list = ((d?.accounts ?? []) as { iban: string; enabled: number }[]).filter(a => a.iban).sort((a, b) => b.enabled - a.enabled).map(a => a.iban);
      if (list.length) { setIbans(list); setAccount(a => a === 'Bank' ? list[0] : a); }
    }).catch(() => {});
  }, []);

  async function call(url: string, init?: RequestInit) {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  async function readFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name); setPreview(null); setMessage('');
    setCsv(await readText(file));
  }
  async function runImport(commit: boolean) {
    setBusy(true); setMessage('');
    try {
      const { ok, data } = await call('/api/bank/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, account, commit, acknowledgeDirection: ackDirection, acknowledgeOverlap: ackOverlap }) });
      setPreview(data);
      if (ok && commit) { setMessage(t('bank.pnl.imported', { new: data.inserted, duplicates: data.duplicates + data.new - data.inserted })); setCsv(''); setFileName(''); setAckDirection(false); setAckOverlap(false); onImported?.(); }
    } finally { setBusy(false); }
  }

  return (
    <details className="rounded-xl border border-slate-800 bg-slate-900 p-5 text-sm text-slate-200">
      <summary className="cursor-pointer text-base font-bold text-white">{t('bank.pnl.importTitle')}</summary>
      <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-300">{t('bank.pnl.statementFile')}
          <input type="file" accept=".xml,.csv,.sta,.mt940,.txt,text/xml,application/xml,text/csv,text/plain" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; /* the same file can be chosen again */ readFile(file); }} className="block mt-1 text-slate-300" />
        </label>
        <label className="text-xs text-slate-300">{t('bank.pnl.account')}
          <input list="statement-accounts" value={account} onChange={e => setAccount(e.target.value)} maxLength={100} className="block mt-1 w-56 bg-slate-950 border border-slate-700 rounded-lg p-2" /><datalist id="statement-accounts">{ibans.map(i => <option key={i} value={i} />)}</datalist>
        </label>
        <button disabled={!csv || busy} onClick={() => runImport(false)} className="px-3 py-2 rounded-lg border border-slate-700 disabled:opacity-50 hover:bg-slate-800 transition-colors">{t('bank.pnl.check')}</button>
        <button disabled={!preview || preview.committed || !!preview.errors?.length || !preview.new || busy || (preview.ambiguousDirection && !ackDirection) || (preview.overlap === preview.new && !ackOverlap)} onClick={() => runImport(true)} className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors">{t('bank.pnl.import')}</button>
      </div>
      {fileName && <div className="text-xs text-slate-400">{t('bank.pnl.file', { name: fileName })}</div>}
      {preview?.format && <div className="text-xs text-slate-400">{t('bank.pnl.format')} <span className="rounded bg-emerald-900/60 px-2 py-0.5 font-semibold text-emerald-200">{FORMATS[preview.format] ?? preview.format}</span></div>}
      {message && <div className="rounded-lg border border-emerald-700 bg-emerald-950/30 p-2 text-emerald-200">{message}</div>}
      {preview?.errors && <div className="rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-amber-200"><strong>{preview.error}</strong><ul className="list-disc pl-5 mt-1">{preview.errors.map(e => <li key={e}>{e}</li>)}</ul></div>}
      {preview?.ambiguousDirection && !preview.errors && (
        <label className="flex items-start gap-2 rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-amber-200"><input type="checkbox" checked={ackDirection} onChange={e => setAckDirection(e.target.checked)} className="mt-1" /><span>{t('bank.pnl.ackDirection')}</span></label>
      )}
      {!!preview?.overlap && !preview.errors && (
        <label className="flex items-start gap-2 rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-amber-200"><input type="checkbox" checked={ackOverlap} onChange={e => setAckOverlap(e.target.checked)} className="mt-1" /><span>{t('bank.pnl.ackOverlap', { count: preview.overlap })}</span></label>
      )}
      {preview && !preview.errors && (
        <div className="space-y-2">
          {preview.statements && preview.statements.length > 0 && <div className="space-y-1">{preview.statements.map(st => <div key={st.iban} className={st.reconciled === false ? 'text-rose-300' : 'text-slate-300'}>{t('bank.pnl.statementLine', { iban: st.iban, entries: st.entries })}{st.opening !== null && st.closing !== null && <>{t('bank.pnl.balance', { opening: st.opening.toFixed(2), closing: st.closing.toFixed(2) })}{st.reconciled ? t('bank.pnl.matches') : t('bank.pnl.mismatch')}</>}</div>)}</div>}
          {preview.warnings && preview.warnings.length > 0 && <ul className="list-disc pl-5 text-amber-300">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
          <div>{t('bank.pnl.summary', { total: preview.total, new: preview.new, duplicates: preview.duplicates, incoming: preview.incoming, outgoing: preview.outgoing })}</div>
          <table className="w-full text-xs"><tbody>{preview.preview.map((r, i) => <tr key={i} className="border-t border-slate-800"><td className="py-1">{r.date}</td><td className="text-right font-mono">{r.sum.toFixed(2)}</td><td className="pl-3">{r.clientName}</td><td className="pl-3 text-slate-400">{r.details}</td></tr>)}</tbody></table>
        </div>
      )}
      </div>
    </details>
  );
}
