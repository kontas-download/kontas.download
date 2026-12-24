'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { useCallback, useEffect, useState } from 'react';
import { Package } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';

type Kind = 'PROJECT' | 'DEPARTMENT' | 'VEHICLE' | 'OTHER';
interface CostObject { id: number; code: string; name: string; kind: Kind; active: number }
interface ReportRow { costObject: CostObject | null; income: number; expense: number; result: number; accounts: { code: string; name: string; amount: number }[] }
interface Source { sourceType: 'SALE' | 'PURCHASE' | 'BANK' | 'ENTRY'; sourceId: number; date: string; amount: number; accounts: string; costObjectId: number | null; label: string; party: string }
const KINDS: Kind[] = ['PROJECT', 'DEPARTMENT', 'VEHICLE', 'OTHER'];

export function CostObjectsClient({ companyId, defaultFrom, defaultTo }: { companyId: number; defaultFrom: string; defaultTo: string }) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<'report' | 'assign' | 'objects'>('report');
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [objects, setObjects] = useState<CostObject[]>([]);
  const [report, setReport] = useState<ReportRow[] | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [onlyUnassigned, setOnlyUnassigned] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState('');
  const [form, setForm] = useState<{ id?: number; code: string; name: string; kind: Kind; active: boolean }>({ code: '', name: '', kind: 'PROJECT', active: true });
  const [message, setMessage] = useState('');
  const money = (n: number) => formatMoney(lang, n);
  const key = (s: Source) => `${s.sourceType}:${s.sourceId}`;

  const call = useCallback(async (url: string, init?: RequestInit) => {
    setMessage('');
    const res = await fetch(url, { cache: 'no-store', ...init });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return null; }
    return body;
  }, [t]);
  const loadObjects = useCallback(async () => {
    const b = await call('/api/cost-objects');
    if (!b) return;
    setObjects(b);
    // The first active object is preselected for assigning; the empty choice removes the assignment.
    const first = (b as CostObject[]).find(o => o.active);
    if (first) setTarget(prev => prev || String(first.id));
  }, [call]);
  const loadReport = useCallback(async () => { const b = await call(`/api/cost-objects/report?from=${from}&to=${to}`); if (b) setReport(b.objects); }, [call, from, to]);
  const loadSources = useCallback(async () => { const b = await call(`/api/cost-objects/assign?from=${from}&to=${to}${onlyUnassigned ? '&unassigned=1' : ''}`); if (b) { setSources(b); setPicked(new Set()); } }, [call, from, to, onlyUnassigned]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the list of objects once
  useEffect(() => { void loadObjects(); }, [loadObjects]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the data of the open tab
  useEffect(() => { if (tab === 'report') void loadReport(); if (tab === 'assign') void loadSources(); }, [tab, loadReport, loadSources]);

  async function assign() {
    if (!sources || !picked.size) return;
    const items = sources.filter(s => picked.has(key(s))).map(s => ({ sourceType: s.sourceType, sourceId: s.sourceId }));
    if (await call('/api/cost-objects/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, items, costObjectId: target === '' ? null : Number(target) }) })) await loadSources();
  }
  async function saveObject() {
    const b = await call('/api/cost-objects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, ...form }) });
    if (b) { setObjects(b); setForm({ code: '', name: '', kind: 'PROJECT', active: true }); }
  }
  async function removeObject(o: CostObject) {
    if (!await askConfirm(t('costObjects.confirmDelete', { name: `${o.code} ${o.name}` }))) return;
    const b = await call(`/api/cost-objects?id=${o.id}`, { method: 'DELETE' });
    if (b) setObjects(b);
  }

  const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100';
  const tabBtn = (id: typeof tab, label: string) => <button type="button" onClick={() => setTab(id)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === id ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}>{label}</button>;
  const objectName = (id: number | null) => { const o = objects.find(x => x.id === id); return o ? `${o.code} ${o.name}` : ''; };
  const sourceLabel = (s: Source) => t(`costObjects.src_${s.sourceType}`);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><Package className="w-6 h-6 text-emerald-400" aria-hidden />{t('costObjects.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('costObjects.intro')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
        <div className="flex gap-1">{tabBtn('report', t('costObjects.tabReport'))}{tabBtn('assign', t('costObjects.tabAssign'))}{tabBtn('objects', t('costObjects.tabObjects'))}</div>
        {tab !== 'objects' && <>
          <label className="flex flex-col gap-1">{t('costObjects.from')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} className={input} /></label>
          <label className="flex flex-col gap-1">{t('costObjects.to')}<input type="date" value={to} onChange={e => setTo(e.target.value)} className={input} /></label>
          {tab === 'report' && report && <ExcelButton file="projektai" disabled={!report.length} className="self-end" sheets={() => {
            const named = report.map(r => ({ ...r, code: r.costObject?.code ?? '', object: r.costObject?.name ?? t('costObjects.unassigned'), kind: r.costObject ? t(`costObjects.kind_${r.costObject.kind}`) : '' }));
            const title = [t('costObjects.title'), `${from} – ${to}`];
            return [
              { name: t('costObjects.tabReport'), title, rows: named, columns: [{ header: t('costObjects.code'), key: 'code' }, { header: t('costObjects.object'), key: 'object' }, { header: t('costObjects.kind'), key: 'kind' }, { header: t('costObjects.income'), key: 'income', money: true }, { header: t('costObjects.expense'), key: 'expense', money: true }, { header: t('costObjects.result'), key: 'result', money: true }] },
              { name: t('costObjects.accounts'), title, rows: named.flatMap(r => r.accounts.map(a => ({ code: r.code, object: r.object, account: a.code, accountName: a.name, amount: a.amount }))), columns: [{ header: t('costObjects.code'), key: 'code' }, { header: t('costObjects.object'), key: 'object' }, { header: t('costObjects.account'), key: 'account' }, { header: t('trialBalance.name'), key: 'accountName' }, { header: t('costObjects.amount'), key: 'amount', money: true }] },
            ];
          }} />}
        </>}
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}

      {tab === 'report' && report && (report.length === 0 ? <p className="text-sm text-slate-400">{t('costObjects.noData')}</p> : (
        <div className="space-y-4">{report.map(r => (
          <section key={r.costObject?.id ?? 'none'} className="rounded-xl border border-slate-800 bg-slate-900 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 p-4">
              <h2 className="font-semibold text-white">{r.costObject ? <><span className="font-mono">{r.costObject.code}</span> {r.costObject.name} <span className="text-xs text-slate-400">{t(`costObjects.kind_${r.costObject.kind}`)}</span></> : <span className="text-amber-300">{t('costObjects.unassigned')}</span>}</h2>
              <p className="font-mono text-slate-300">{t('costObjects.income')} {money(r.income)} · {t('costObjects.expense')} {money(r.expense)} · <span className={r.result >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{t('costObjects.result')} {money(r.result)}</span></p>
            </div>
            <table className="w-full"><tbody className="divide-y divide-slate-800/60">{r.accounts.map(a => (
              <tr key={a.code}><td className="p-2 pl-4" data-label={t('costObjects.account')}><span className="font-mono">{a.code}</span> <span className="text-slate-400">{a.name}</span></td><td className="p-2 pr-4 text-right font-mono" data-label={t('costObjects.amount')}>{money(a.amount)}</td></tr>
            ))}</tbody></table>
          </section>
        ))}</div>
      ))}

      {tab === 'assign' && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 p-4">
            <label className="flex items-center gap-2"><input type="checkbox" checked={onlyUnassigned} onChange={e => setOnlyUnassigned(e.target.checked)} />{t('costObjects.onlyUnassigned')}</label>
            <select value={target} onChange={e => setTarget(e.target.value)} aria-label={t('costObjects.assignTo')} className={input}>
              <option value="">{t('costObjects.clear')}</option>
              {objects.filter(o => o.active).map(o => <option key={o.id} value={o.id}>{o.code} {o.name}</option>)}
            </select>
            <button type="button" onClick={assign} disabled={!picked.size} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('costObjects.assign', { n: picked.size })}</button>
            {!objects.length && <span className="text-amber-300">{t('costObjects.createFirst')}</span>}
          </div>
          {sources && (sources.length === 0 ? <p className="p-4 text-slate-400">{t('costObjects.noSources')}</p> : (
            <div className="overflow-x-auto"><table className="w-full">
              <thead className="text-xs text-slate-400"><tr>
                <th className="p-2"><input type="checkbox" aria-label={t('costObjects.pickAll')} checked={picked.size === sources.length} onChange={e => setPicked(e.target.checked ? new Set(sources.map(key)) : new Set())} /></th>
                <th className="p-2 text-left">{t('costObjects.date')}</th><th className="p-2 text-left">{t('costObjects.document')}</th><th className="p-2 text-left">{t('costObjects.accounts')}</th><th className="p-2 text-right">{t('costObjects.amount')}</th><th className="p-2 text-left">{t('costObjects.object')}</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-800/60">{sources.map(s => (
                <tr key={key(s)}>
                  <td className="p-2 text-center"><input type="checkbox" aria-label={`${sourceLabel(s)} ${s.label}`} checked={picked.has(key(s))} onChange={e => setPicked(p => { const n = new Set(p); if (e.target.checked) n.add(key(s)); else n.delete(key(s)); return n; })} /></td>
                  <td className="p-2 font-mono text-xs" data-label={t('costObjects.date')}>{s.date.slice(0, 10)}</td>
                  <td className="p-2" data-label={t('costObjects.document')}><span className="text-xs text-slate-400">{sourceLabel(s)}</span> <span className="font-mono">{s.label}</span> <span className="text-slate-400">{s.party}</span></td>
                  <td className="p-2 font-mono text-xs" data-label={t('costObjects.accounts')}>{s.accounts}</td>
                  <td className="p-2 text-right font-mono" data-label={t('costObjects.amount')}>{money(s.amount)}</td>
                  <td className="p-2" data-label={t('costObjects.object')}>{objectName(s.costObjectId)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ))}
        </section>
      )}

      {tab === 'objects' && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-800 p-4">
            <label className="flex flex-col gap-1">{t('costObjects.code')}<input value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} className={`${input} w-28 font-mono`} /></label>
            <label className="flex flex-col gap-1">{t('costObjects.name')}<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${input} w-64`} /></label>
            <label className="flex flex-col gap-1">{t('costObjects.kind')}<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as Kind })} className={input}>{KINDS.map(k => <option key={k} value={k}>{t(`costObjects.kind_${k}`)}</option>)}</select></label>
            {form.id !== undefined && <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} />{t('costObjects.active')}</label>}
            <button type="button" onClick={saveObject} disabled={!form.code.trim() || !form.name.trim()} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{form.id !== undefined ? t('costObjects.save') : t('costObjects.add')}</button>
            {form.id !== undefined && <button type="button" onClick={() => setForm({ code: '', name: '', kind: 'PROJECT', active: true })} className="px-2 py-2 text-slate-400 hover:text-white">{t('costObjects.cancel')}</button>}
          </div>
          {objects.length === 0 ? <p className="p-4 text-slate-400">{t('costObjects.none')}</p> : (
            <table className="w-full"><tbody className="divide-y divide-slate-800/60">{objects.map(o => (
              <tr key={o.id} className={o.active ? '' : 'opacity-50'}>
                <td className="p-2 pl-4 font-mono" data-label={t('costObjects.code')}>{o.code}</td>
                <td className="p-2" data-label={t('costObjects.name')}>{o.name}</td>
                <td className="p-2 text-slate-400" data-label={t('costObjects.kind')}>{t(`costObjects.kind_${o.kind}`)}{o.active ? '' : ` · ${t('costObjects.inactive')}`}</td>
                <td className="p-2 pr-4 text-right whitespace-nowrap">
                  <button type="button" onClick={() => setForm({ id: o.id, code: o.code, name: o.name, kind: o.kind, active: !!o.active })} className="px-2 text-emerald-300 hover:text-emerald-200">{t('costObjects.edit')}</button>
                  <button type="button" onClick={() => removeObject(o)} className="px-2 text-rose-300 hover:text-rose-200">{t('costObjects.delete')}</button>
                </td>
              </tr>
            ))}</tbody></table>
          )}
        </section>
      )}
    </div>
  );
}
