'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';
import { DocLanguageSelect } from '@/components/DocLanguageSelect';
import { findCatalogItem, type CatalogItem } from '@/lib/item-catalog';

type Kind = 'QUOTE' | 'ORDER' | 'PROFORMA';
const KINDS: Kind[] = ['QUOTE', 'ORDER', 'PROFORMA'];
interface Line { itemName: string; itemCode?: string | null; quantity: number | string; price: number | string; vatRate: number | string; taxCode?: string | null }
interface Row { id: number; kind: Kind; series: string; number: string; date: string; dueDate: string | null; clientName: string; sumWithVat: number; status: string; saleNumber: string; sourceNumber: string; saleId: number | null }
interface Offer { id: number; kind: Kind; sellerVatMode: string; series: string; number: string; date: string; dueDate: string | null; clientId: number | null; clientName: string; notes: string | null; status: string; sourceOfferId: number | null; saleId: number | null; sumWithoutVat: number; vat: number; sumWithVat: number; items: Line[] }
interface Form { id: number | null; kind: Kind; series: string; number: string; date: string; dueDate: string; clientId: string; notes: string; items: Line[] }
const plusDays = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
const uuid = () => crypto.randomUUID();

export function OffersClient({ companyId, today, clients, chargesVat, defaultVat, catalog }: { companyId: number; today: string; clients: { id: number; name: string }[]; chargesVat: boolean; defaultVat: number; catalog: CatalogItem[] }) {
  const { t, lang } = useI18n();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [kind, setKind] = useState<Kind | ''>('');
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [invoice, setInvoice] = useState<{ series: string; number: string; saleDate: string; payUntil: string } | null>(null);
  const [mail, setMail] = useState<{ to: string; subject: string; text: string; lang: string; configured: boolean; requestId: string } | null>(null);
  const [message, setMessage] = useState('');
  const [info, setInfo] = useState('');
  const money = (n: number) => formatMoney(lang, n);
  const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100';
  const btn = 'rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50';
  const emptyLine = (): Line => ({ itemName: '', itemCode: '', quantity: 1, price: 0, vatRate: defaultVat });

  const call = useCallback(async (url: string, init?: RequestInit) => {
    setMessage(''); setInfo('');
    const res = await fetch(url, { cache: 'no-store', ...init });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return null; }
    return body;
  }, [t]);
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, ...(body as object) }) });
  const load = useCallback(async () => { const b = await call(`/api/sales-offers?year=${year}${kind ? `&kind=${kind}` : ''}`); if (b) setRows(b); }, [call, year, kind]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the documents of the year
  useEffect(() => { void load(); }, [load]);

  async function newDoc(k: Kind) {
    const b = await call('/api/sales-offers?numbers=1');
    if (!b) return;
    setOffer(null);
    setForm({ id: null, kind: k, series: b.next[k].series, number: '', date: today, dueDate: plusDays(today, k === 'PROFORMA' ? 7 : 30), clientId: '', notes: '', items: [emptyLine()] });
  }
  function editDoc(o: Offer) {
    setForm({ id: o.id, kind: o.kind, series: o.series, number: o.number, date: o.date, dueDate: o.dueDate || '', clientId: o.clientId ? String(o.clientId) : '', notes: o.notes || '', items: o.items.map(l => ({ ...l })) });
  }
  async function open(id: number) { const b = await call(`/api/sales-offers?id=${id}`); if (b) { setForm(null); setInvoice(null); setMail(null); setOffer(b); } }
  async function save() {
    if (!form) return;
    const items = form.items.filter(l => String(l.itemName).trim()).map(l => ({ ...l, quantity: Number(String(l.quantity).replace(',', '.')), price: String(l.price).replace(',', '.'), vatRate: chargesVat ? Number(l.vatRate) : 0 }));
    const b = await call('/api/sales-offers', json(form.id ? 'PUT' : 'POST', { ...form, items, clientId: Number(form.clientId) }));
    if (b) { setForm(null); setOffer(b); await load(); }
  }
  async function act(body: object) {
    if (!offer) return null;
    const b = await call(`/api/sales-offers/${offer.id}`, json('POST', body));
    return b;
  }
  async function status(s: string) { const b = await act({ action: 'status', status: s }); if (b) { setOffer(b); await load(); } }
  async function convert(target: Kind) { const b = await act({ action: 'convert', target, date: today, ...(target === 'PROFORMA' ? { dueDate: plusDays(today, 7) } : {}) }); if (b) { setOffer(b); await load(); } }
  async function issue() {
    if (!invoice) return;
    const b = await act({ action: 'invoice', ...invoice });
    if (b) { setInvoice(null); setOffer(b.offer); setInfo(t('offers.issued', { number: b.number })); await load(); }
  }
  async function remove() {
    if (!offer || !await askConfirm(t('offers.confirmDelete', { number: `${offer.series} ${offer.number}` }))) return;
    if (await call(`/api/sales-offers?id=${offer.id}`, { method: 'DELETE' })) { setOffer(null); await load(); }
  }
  async function openMail(docLang = '') {
    if (!offer) return;
    const b = await call(`/api/sales-offers/${offer.id}/email${docLang ? `?lang=${docLang}` : ''}`);
    if (b) setMail({ to: b.to, subject: b.subject, text: b.text, lang: docLang, configured: b.configured, requestId: uuid() });
  }
  async function send() {
    if (!offer || !mail) return;
    const res = await fetch(`/api/sales-offers/${offer.id}/email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: mail.to, subject: mail.subject, text: mail.text, lang: mail.lang || undefined, requestId: mail.requestId }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return; }
    setMail(null); setInfo(t('offers.mailSent')); await open(offer.id); await load();
  }
  const setLine = (i: number, patch: Partial<Line>) => form && setForm({ ...form, items: form.items.map((l, j) => j === i ? { ...l, ...patch } : l) });
  const setLineName = (i: number, itemName: string) => { const hit = findCatalogItem(catalog, itemName); setLine(i, hit ? { itemName: hit.name, itemCode: hit.code || '', price: hit.price } : { itemName }); };
  const formTotal = form ? form.items.reduce((n, l) => n + (Number(String(l.quantity).replace(',', '.')) || 0) * (Number(String(l.price).replace(',', '.')) || 0) * (1 + (chargesVat ? Number(l.vatRate) || 0 : 0) / 100), 0) : 0;
  const offerVat = offer?.sellerVatMode === 'STANDARD_VAT';
  const open_ = offer && !['INVOICED', 'REJECTED', 'CANCELLED'].includes(offer.status);
  const statusBadge = (s: string) => <span className={`rounded px-2 py-0.5 text-xs ${s === 'INVOICED' ? 'bg-emerald-900/60 text-emerald-200' : s === 'ACCEPTED' ? 'bg-sky-900/60 text-sky-200' : s === 'REJECTED' || s === 'CANCELLED' ? 'bg-slate-800 text-slate-400' : 'bg-slate-800 text-slate-200'}`}>{t(`offers.status_${s}`)}</span>;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><FileText className="w-6 h-6 text-emerald-400" aria-hidden />{t('offers.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('offers.intro')}</p>
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}
      {info && <p role="status" className="rounded-xl border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-200">{info}</p>}

      <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 p-4">
          {(['', ...KINDS] as (Kind | '')[]).map(k => <button key={k || 'all'} type="button" onClick={() => setKind(k)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${kind === k ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}>{k ? t(`offers.tab_${k}`) : t('offers.all')}</button>)}
          <label className="ml-auto flex items-center gap-2 text-slate-300">{t('offers.year')}<input type="number" value={year} onChange={e => setYear(Number(e.target.value))} className={`${input} w-24`} /></label>
          <ExcelButton file="pasiulymai" disabled={!rows.length} sheets={() => [{ name: t('offers.title'), rows: rows.map(r => ({ ...r, doc: `${r.series} ${r.number}`.trim(), kind: t(`offers.kind_${r.kind}`), status: t(`offers.status_${r.status}`) })),
            columns: [{ header: t('offers.number'), key: 'doc' }, { header: t('offers.kind'), key: 'kind' }, { header: t('offers.date'), key: 'date' }, { header: t('invoices.payUntil'), key: 'dueDate' }, { header: t('offers.client'), key: 'clientName' }, { header: t('offers.sum'), key: 'sumWithVat', money: true }, { header: t('offers.status'), key: 'status' }, { header: t('receivables.colInvoice'), key: 'saleNumber' }] }]} />
        </div>
        <div className="flex flex-wrap gap-2 border-b border-slate-800 p-4">
          {KINDS.map(k => <button key={k} type="button" disabled={!clients.length} onClick={() => newDoc(k)} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">+ {t(`offers.kind_${k}`)}</button>)}
          {!clients.length && <p className="text-xs text-amber-300">{t('offers.noClients')}</p>}
        </div>
        {rows.length === 0 ? <p className="p-4 text-slate-400">{t('offers.none')}</p> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('offers.number')}</th><th className="p-2 text-left">{t('offers.kind')}</th><th className="p-2 text-left">{t('offers.date')}</th><th className="p-2 text-left">{t('offers.client')}</th><th className="p-2 text-right">{t('offers.sum')}</th><th className="p-2 text-left">{t('offers.status')}</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-800/60">{rows.map(r => (
              <tr key={r.id} className={offer?.id === r.id ? 'bg-slate-800/40' : ''}>
                <td className="p-2 font-mono text-xs" data-label={t('offers.number')}>{r.series} {r.number}</td>
                <td className="p-2" data-label={t('offers.kind')}>{t(`offers.kind_${r.kind}`)}</td>
                <td className="p-2 font-mono text-xs" data-label={t('offers.date')}>{r.date}</td>
                <td className="p-2" data-label={t('offers.client')}>{r.clientName}</td>
                <td className="p-2 text-right font-mono" data-label={t('offers.sum')}>{money(r.sumWithVat)}</td>
                <td className="p-2" data-label={t('offers.status')}>{statusBadge(r.status)}{r.saleNumber && <span className="ml-2 text-xs text-slate-400">{r.saleNumber}</span>}</td>
                <td className="p-2 text-right"><button type="button" onClick={() => open(r.id)} className="px-2 font-semibold text-emerald-300">{t('offers.open')}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {form && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300 space-y-3">
          <h2 className="font-semibold text-white">{t(`offers.kind_${form.kind}`)}{form.id ? ` ${form.series} ${form.number}` : ''}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">{t('offers.client')}<select value={form.clientId} onChange={e => setForm({ ...form, clientId: e.target.value })} className={input}><option value="" disabled>{t('offers.chooseClient')}</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="flex flex-col gap-1">{t('offers.series')}<input value={form.series} onChange={e => setForm({ ...form, series: e.target.value })} className={`${input} w-24`} /></label>
            <label className="flex flex-col gap-1">{t('offers.number')}<input value={form.number} placeholder="auto" onChange={e => setForm({ ...form, number: e.target.value })} className={`${input} w-32`} /></label>
            <label className="flex flex-col gap-1">{t('offers.date')}<input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={input} /></label>
            <label className="flex flex-col gap-1">{form.kind === 'PROFORMA' ? t('offers.payBy') : t('offers.validUntil')}<input type="date" value={form.dueDate} onChange={e => setForm({ ...form, dueDate: e.target.value })} className={input} /></label>
          </div>
          <datalist id="offer-catalog">{catalog.map(c => <option key={c.name} value={c.name}>{`${formatMoney(lang, c.price)}${c.code ? ' · ' + c.code : ''}`}</option>)}</datalist>
          {!chargesVat && <p className="text-xs text-slate-400">{t('offers.vatFree')}</p>}
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr><th className="pb-1 pr-2 text-left font-medium">{t('offers.item')}</th><th className="w-24 pb-1 pr-2 text-right font-medium">{t('offers.qty')}</th><th className="w-28 pb-1 pr-2 text-right font-medium">{chargesVat ? t('offers.price') : t('offers.priceNoVat')}</th>{chargesVat && <th className="w-20 pb-1 pr-2 text-right font-medium">{t('offers.vat')}</th>}<th /></tr></thead>
            <tbody>{form.items.map((l, i) => (
              <tr key={i}>
                <td className="py-1 pr-2"><input list="offer-catalog" value={l.itemName} onChange={e => setLineName(i, e.target.value)} aria-label={t('offers.item')} className={`${input} w-full`} /></td>
                <td className="py-1 pr-2"><input inputMode="decimal" value={l.quantity} onChange={e => setLine(i, { quantity: e.target.value })} aria-label={t('offers.qty')} className={`${input} w-full text-right`} /></td>
                <td className="py-1 pr-2"><input inputMode="decimal" value={l.price} onChange={e => setLine(i, { price: e.target.value })} aria-label={chargesVat ? t('offers.price') : t('offers.priceNoVat')} className={`${input} w-full text-right`} /></td>
                {chargesVat && <td className="py-1 pr-2"><input inputMode="decimal" value={l.vatRate} onChange={e => setLine(i, { vatRate: e.target.value })} aria-label={t('offers.vat')} className={`${input} w-full text-right`} /></td>}
                <td className="py-1 text-right"><button type="button" aria-label={t('offers.removeLine')} disabled={form.items.length < 2} onClick={() => setForm({ ...form, items: form.items.filter((_, j) => j !== i) })} className="px-2 text-rose-300 disabled:opacity-30">×</button></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setForm({ ...form, items: [...form.items, emptyLine()] })} className={btn}>{t('offers.addLine')}</button>
            <p className="font-semibold text-white">{t('offers.total')}: {money(Math.round(formTotal * 100) / 100)}</p>
          </div>
          <label className="flex flex-col gap-1">{t('offers.notes')}<textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} rows={2} className={input} /></label>
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={!form.clientId || !form.date || !form.items.some(l => String(l.itemName).trim())} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('offers.save')}</button>
            <button type="button" onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-slate-300 hover:bg-slate-800">{t('offers.cancel')}</button>
          </div>
        </section>
      )}

      {offer && !form && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 p-4">
            <div>
              <h2 className="font-semibold text-white">{t(`offers.kind_${offer.kind}`)} {offer.series} {offer.number} {statusBadge(offer.status)}</h2>
              <p className="text-xs text-slate-400">{offer.clientName} · {offer.date}{offer.dueDate && ` · ${offer.kind === 'PROFORMA' ? t('offers.payBy') : t('offers.validUntil')} ${offer.dueDate}`}</p>
              {offer.saleId && <p className="text-xs text-emerald-300"><Link href="/invoices" className="underline">{t('offers.invoicedAs', { number: rows.find(r => r.id === offer.id)?.saleNumber || '' })}</Link></p>}
              {offer.sourceOfferId && <p className="text-xs text-slate-400">{t('offers.fromSource', { number: rows.find(r => r.id === offer.id)?.sourceNumber || '' })}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={`/api/sales-offers/${offer.id}/pdf`} target="_blank" rel="noreferrer" className={btn}>{t('offers.pdf')}</a>
              <button type="button" onClick={() => openMail()} className={btn}>{t('offers.email')}</button>
              {offer.status !== 'INVOICED' && <button type="button" onClick={() => editDoc(offer)} className={btn}>{t('offers.edit')}</button>}
              {offer.status !== 'INVOICED' && <button type="button" onClick={remove} className={`${btn} text-rose-300`}>{t('offers.delete')}</button>}
            </div>
          </div>
          <div className="overflow-x-auto p-4"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr><th className="p-2 text-left">{t('offers.item')}</th><th className="p-2 text-right">{t('offers.qty')}</th><th className="p-2 text-right">{offerVat ? t('offers.price') : t('offers.priceNoVat')}</th>{offerVat && <th className="p-2 text-right">{t('offers.vat')}</th>}<th className="p-2 text-right">{t('offers.sum')}</th></tr></thead>
            <tbody className="divide-y divide-slate-800/60">{offer.items.map((l, i) => (
              <tr key={i}><td className="p-2">{l.itemName}</td><td className="p-2 text-right font-mono">{l.quantity}</td><td className="p-2 text-right font-mono">{money(Number(l.price))}</td>{offerVat && <td className="p-2 text-right font-mono">{l.vatRate}</td>}<td className="p-2 text-right font-mono">{money((l as Line & { sumWithVat: number }).sumWithVat)}</td></tr>
            ))}</tbody>
          </table>
          <p className="mt-2 text-right font-semibold text-white">{t('offers.total')}: {money(offer.sumWithVat)}</p></div>

          {mail && (
            <div className="space-y-2 border-t border-slate-800 p-4">
              {!mail.configured && <p className="text-amber-300">{t('offers.mailNotConfigured')}</p>}
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-slate-300">{t('offers.mailTo')}<input type="email" value={mail.to} onChange={e => setMail({ ...mail, to: e.target.value })} className={`${input} w-72`} /></label>
                <label className="flex flex-col gap-1 text-slate-300">{t('offers.docLang')}<DocLanguageSelect value={mail.lang} onChange={v => openMail(v)} className={input} /></label>
              </div>
              <label className="flex flex-col gap-1 text-slate-300">{t('offers.mailSubject')}<input value={mail.subject} onChange={e => setMail({ ...mail, subject: e.target.value })} className={input} /></label>
              <label className="flex flex-col gap-1 text-slate-300">{t('offers.mailText')}<textarea value={mail.text} onChange={e => setMail({ ...mail, text: e.target.value })} rows={7} className={input} /></label>
              <div className="flex gap-2"><button type="button" onClick={send} disabled={!mail.configured || !mail.to} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('offers.mailSend')}</button><button type="button" onClick={() => setMail(null)} className="rounded-lg px-4 py-2 text-slate-300 hover:bg-slate-800">{t('offers.cancel')}</button></div>
            </div>
          )}

          {open_ && (
            <div className="space-y-3 border-t border-slate-800 p-4">
              <div className="flex flex-wrap gap-2">
                {offer.status !== 'ACCEPTED' && <button type="button" onClick={() => status('ACCEPTED')} className={btn}>{t('offers.markAccepted')}</button>}
                <button type="button" onClick={() => status('REJECTED')} className={btn}>{t('offers.markRejected')}</button>
                <button type="button" onClick={() => status('CANCELLED')} className={btn}>{t('offers.markCancelled')}</button>
                {offer.kind === 'QUOTE' && <button type="button" onClick={() => convert('ORDER')} className={btn}>{t('offers.toOrder')}</button>}
                {offer.kind !== 'PROFORMA' && <button type="button" onClick={() => convert('PROFORMA')} className={btn}>{t('offers.toProforma')}</button>}
                <button type="button" onClick={async () => { const b = await call('/api/sales-offers?numbers=1'); if (b) setInvoice({ series: b.invoiceSeries, number: '', saleDate: today, payUntil: offer.kind === 'PROFORMA' && offer.dueDate && offer.dueDate >= today ? offer.dueDate : plusDays(today, 14) }); }} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500">{t('offers.toInvoice')}</button>
              </div>
              {invoice && (
                <div className="space-y-2 rounded-lg border border-slate-700 p-3">
                  <div className="flex flex-wrap items-end gap-3 text-slate-300">
                    <label className="flex flex-col gap-1">{t('offers.invoiceSeries')}<input value={invoice.series} onChange={e => setInvoice({ ...invoice, series: e.target.value })} className={`${input} w-24`} /></label>
                    <label className="flex flex-col gap-1">{t('offers.invoiceNumber')}<input value={invoice.number} onChange={e => setInvoice({ ...invoice, number: e.target.value })} className={`${input} w-40`} /></label>
                    <label className="flex flex-col gap-1">{t('offers.invoiceDate')}<input type="date" value={invoice.saleDate} onChange={e => setInvoice({ ...invoice, saleDate: e.target.value })} className={input} /></label>
                    <label className="flex flex-col gap-1">{t('offers.invoiceDue')}<input type="date" value={invoice.payUntil} onChange={e => setInvoice({ ...invoice, payUntil: e.target.value })} className={input} /></label>
                  </div>
                  <p className="max-w-3xl text-xs text-slate-400">{t('offers.invoiceHint')}</p>
                  <div className="flex gap-2"><button type="button" onClick={issue} disabled={!invoice.series || !invoice.saleDate} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">{t('offers.toInvoice')}</button><button type="button" onClick={() => setInvoice(null)} className="rounded-lg px-4 py-2 text-slate-300 hover:bg-slate-800">{t('offers.cancel')}</button></div>
                </div>
              )}
            </div>
          )}
          {offer && ['REJECTED', 'CANCELLED'].includes(offer.status) && <div className="border-t border-slate-800 p-4"><button type="button" onClick={() => status('DRAFT')} className={btn}>{t('offers.markDraft')}</button></div>}
        </section>
      )}
    </div>
  );
}
