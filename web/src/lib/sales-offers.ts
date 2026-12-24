import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { calculateLine, totalLines } from './money';
import { companyTaxMode, validTaxDate, type TaxMode } from './tax';
import { getNextDocumentNumber } from './numbering';
import { createInvoice } from './sales';
import { companyLogoDataUrl } from './company-logo';
import { isDocLang, resolveDocLang } from './doc-language';
import type { InvoiceDocument, OfferKind, Party } from './invoice-document';

// Quotes, sales orders and pro forma invoices. They post nothing: the accounting starts with the invoice issued from one of them
// (createInvoice, the same as a manual invoice). A quote can become an order or a pro forma invoice; any of them an invoice.
// Statuses: DRAFT -> SENT (after e-mail) -> ACCEPTED / REJECTED / CANCELLED; INVOICED is set only by issuing the invoice and is
// cleared again when that invoice is deleted (trigger in sales-offer-schema.ts).
export const KINDS: OfferKind[] = ['QUOTE', 'ORDER', 'PROFORMA'];
export const DEFAULT_SERIES: Record<OfferKind, string> = { QUOTE: 'KP', ORDER: 'UZS', PROFORMA: 'IS' };
export const MANUAL_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'CANCELLED'] as const;
const CLOSED = new Set(['REJECTED', 'CANCELLED', 'INVOICED']);

export interface OfferLine { itemName: string; itemCode?: string | null; quantity: number; price: number; vatRate: number; taxCode?: string | null }
interface OfferRow { id: number; companyId: number; kind: OfferKind; series: string; number: string; date: string; dueDate: string | null; clientId: number | null; clientName: string; clientCode: string | null; clientVatCode: string | null; currencyCode: string; sellerVatMode: TaxMode; sumWithoutVat: number; vat: number; sumWithVat: number; notes: string | null; status: string; sourceOfferId: number | null; saleId: number | null }

const kindOf = (v: unknown): OfferKind => {
  if (!KINDS.includes(v as OfferKind)) throw new HttpError(400, 'Neteisinga dokumento rūšis');
  return v as OfferKind;
};
function offerRow(db: Database.Database, companyId: number, id: unknown): OfferRow {
  const row = Number.isSafeInteger(Number(id)) ? db.prepare('SELECT * FROM SalesOffer WHERE id=? AND companyId=?').get(Number(id), companyId) as OfferRow | undefined : undefined;
  if (!row) throw new HttpError(404, 'Dokumentas nerastas');
  return row;
}
const lines = (db: Database.Database, id: number) => db.prepare('SELECT itemName, itemCode, quantity, price, vatRate, taxCode, sumWithoutVat, sumWithVat FROM SalesOfferItem WHERE offerId=? ORDER BY id').all(id) as (OfferLine & { sumWithoutVat: number; sumWithVat: number })[];

export function nextOfferNumber(db: Database.Database, companyId: number, kind: OfferKind, series: string) {
  return getNextDocumentNumber(db.prepare('SELECT series, number FROM SalesOffer WHERE companyId=? AND kind=?').all(companyId, kind), 'number', { seriesKey: 'series', series, defaultWidth: 6 });
}

export function listOffers(db: Database.Database, companyId: number, filter: { kind?: unknown; year?: unknown }) {
  const kind = filter.kind ? kindOf(filter.kind) : null;
  const year = Number(filter.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Neteisingi metai');
  return db.prepare(`SELECT o.id, o.kind, o.series, o.number, o.date, o.dueDate, o.clientId, o.clientName, o.sumWithVat, o.status, o.sourceOfferId, o.saleId,
      TRIM(COALESCE(s.series,'')||' '||COALESCE(s.number,'')) saleNumber, TRIM(COALESCE(src.series,'')||' '||COALESCE(src.number,'')) sourceNumber
    FROM SalesOffer o LEFT JOIN Sale s ON s.id=o.saleId LEFT JOIN SalesOffer src ON src.id=o.sourceOfferId
    WHERE o.companyId=? AND substr(o.date,1,4)=? ${kind ? 'AND o.kind=?' : ''} ORDER BY o.date DESC, o.id DESC`).all(...[companyId, String(year), ...(kind ? [kind] : [])]);
}

export function getOffer(db: Database.Database, companyId: number, id: unknown) {
  const o = offerRow(db, companyId, id);
  return { ...o, items: lines(db, o.id) };
}

function parseLines(value: unknown, mode: TaxMode): OfferLine[] {
  if (!Array.isArray(value) || !value.length || value.length > 200) throw new HttpError(400, 'Dokumente turi būti nuo 1 iki 200 eilučių');
  return value.map(raw => {
    const l = (raw || {}) as Record<string, unknown>;
    const itemName = typeof l.itemName === 'string' ? l.itemName.trim() : '';
    if (!itemName || itemName.length > 300) throw new HttpError(400, 'Nurodykite eilutės pavadinimą');
    const vatRate = Number(l.vatRate ?? 0);
    if (mode !== 'STANDARD_VAT' && vatRate !== 0) throw new HttpError(400, 'Taikant režimą be PVM arba SVS, pardavime mokestis neskaičiuojamas');
    const line = calculateLine({ quantity: l.quantity, price: l.price, vatRate: mode === 'STANDARD_VAT' ? l.vatRate ?? 0 : 0 });
    const taxCode = mode === 'STANDARD_VAT' && typeof l.taxCode === 'string' && l.taxCode.trim() ? l.taxCode.trim().toUpperCase().slice(0, 10) : null;
    return { itemName, itemCode: typeof l.itemCode === 'string' && l.itemCode.trim() ? l.itemCode.trim().slice(0, 100) : null, quantity: line.qty, price: line.price, vatRate: line.vatRate, taxCode };
  });
}

/** Creates (no id) or changes a quote, order or pro forma invoice. An invoiced document cannot change. */
export function saveOffer(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const existing = input.id === undefined || input.id === null || input.id === '' ? null : offerRow(db, companyId, input.id);
  if (existing?.status === 'INVOICED') throw new HttpError(409, 'Pagal dokumentą jau išrašyta sąskaita: jo keisti negalima');
  const kind = existing ? existing.kind : kindOf(input.kind);
  const date = input.date;
  if (!validTaxDate(date)) throw new HttpError(400, 'Neteisinga data');
  const dueDate = input.dueDate === undefined || input.dueDate === null || input.dueDate === '' ? null : input.dueDate;
  if (dueDate !== null && (!validTaxDate(dueDate) || dueDate < date)) throw new HttpError(400, 'Galiojimo ar apmokėjimo data ankstesnė už dokumento datą');
  const client = db.prepare('SELECT id, name, code, vatCode FROM Client WHERE id=? AND companyId=?').get(Number(input.clientId), companyId) as { id: number; name: string; code: string | null; vatCode: string | null } | undefined;
  if (!client) throw new HttpError(400, 'Klientas nerastas šioje įmonėje');
  const mode = companyTaxMode(companyId, date);
  const items = parseLines(input.items, mode);
  const totals = totalLines(items);
  const series = typeof input.series === 'string' && input.series.trim() ? input.series.trim().slice(0, 20) : existing?.series ?? DEFAULT_SERIES[kind];
  const number = typeof input.number === 'string' && input.number.trim() ? input.number.trim().slice(0, 40) : existing && existing.series === series ? existing.number : nextOfferNumber(db, companyId, kind, series);
  const clash = db.prepare('SELECT id FROM SalesOffer WHERE companyId=? AND kind=? AND series=? AND number=? AND id<>?').get(companyId, kind, series, number, existing?.id ?? 0);
  if (clash) throw new HttpError(409, 'Dokumentas tokiu numeriu jau yra');
  const notes = typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim().slice(0, 1000) : null;
  const sourceOfferId = existing ? existing.sourceOfferId : Number.isSafeInteger(Number(input.sourceOfferId)) && Number(input.sourceOfferId) > 0 ? offerRow(db, companyId, input.sourceOfferId).id : null;
  return db.transaction(() => {
    const row = { companyId, kind, series, number, date, dueDate, clientId: client.id, clientName: client.name, clientCode: client.code, clientVatCode: client.vatCode, sellerVatMode: mode, ...totals, notes, sourceOfferId };
    let id: number;
    if (existing) {
      id = existing.id;
      db.prepare(`UPDATE SalesOffer SET series=@series, number=@number, date=@date, dueDate=@dueDate, clientId=@clientId, clientName=@clientName, clientCode=@clientCode, clientVatCode=@clientVatCode,
        sellerVatMode=@sellerVatMode, sumWithoutVat=@sumWithoutVat, vat=@vat, sumWithVat=@sumWithVat, notes=@notes, updatedAt=datetime('now') WHERE id=@id AND companyId=@companyId`).run({ ...row, id });
      db.prepare('DELETE FROM SalesOfferItem WHERE offerId=?').run(id);
    } else {
      id = Number(db.prepare(`INSERT INTO SalesOffer(companyId, kind, series, number, date, dueDate, clientId, clientName, clientCode, clientVatCode, sellerVatMode, sumWithoutVat, vat, sumWithVat, notes, sourceOfferId)
        VALUES(@companyId, @kind, @series, @number, @date, @dueDate, @clientId, @clientName, @clientCode, @clientVatCode, @sellerVatMode, @sumWithoutVat, @vat, @sumWithVat, @notes, @sourceOfferId)`).run(row).lastInsertRowid);
    }
    const insert = db.prepare('INSERT INTO SalesOfferItem(offerId, itemName, itemCode, quantity, price, vatRate, taxCode, sumWithoutVat, sumWithVat) VALUES(?,?,?,?,?,?,?,?,?)');
    for (const l of items) { const c = calculateLine(l); insert.run(id, l.itemName, l.itemCode ?? null, c.qty, c.price, c.vatRate, l.taxCode ?? null, c.lineNoVat, c.lineWithVat); }
    return id;
  })();
}

export function setOfferStatus(db: Database.Database, companyId: number, id: unknown, status: unknown) {
  const o = offerRow(db, companyId, id);
  if (!(MANUAL_STATUSES as readonly string[]).includes(status as string)) throw new HttpError(400, 'Neteisinga būsena');
  if (o.status === 'INVOICED') throw new HttpError(409, 'Pagal dokumentą jau išrašyta sąskaita: jo keisti negalima');
  db.prepare("UPDATE SalesOffer SET status=?, updatedAt=datetime('now') WHERE id=? AND companyId=?").run(status, o.id, companyId);
  return getOffer(db, companyId, o.id);
}

export function deleteOffer(db: Database.Database, companyId: number, id: unknown) {
  const o = offerRow(db, companyId, id);
  if (o.status === 'INVOICED') throw new HttpError(409, 'Pagal dokumentą jau išrašyta sąskaita: jo keisti negalima');
  db.prepare('DELETE FROM SalesOffer WHERE id=? AND companyId=?').run(o.id, companyId);
}

/** A quote (or an order) copied into an order or a pro forma invoice; the source is marked accepted. The new document gets
 *  `dueDate` when given; otherwise an order keeps the validity of the quote and a pro forma invoice has no pay-by date. */
export function convertOffer(db: Database.Database, companyId: number, id: unknown, target: unknown, date: unknown, dueDate?: unknown) {
  const o = getOffer(db, companyId, id);
  const kind = kindOf(target);
  if (kind === 'QUOTE' || kind === o.kind || (o.kind === 'PROFORMA')) throw new HttpError(400, 'Šio dokumento į pasirinktą rūšį perkelti negalima');
  if (CLOSED.has(o.status)) throw new HttpError(409, 'Atmestas, atšauktas ar jau sąskaita tapęs dokumentas nebeperkeliamas');
  return db.transaction(() => {
    const keep = kind === 'ORDER' && o.dueDate && validTaxDate(date) && o.dueDate >= date ? o.dueDate : null;
    const newId = saveOffer(db, companyId, { kind, date, dueDate: dueDate || keep, clientId: o.clientId, notes: o.notes, items: o.items, sourceOfferId: o.id });
    db.prepare("UPDATE SalesOffer SET status='ACCEPTED', updatedAt=datetime('now') WHERE id=? AND companyId=?").run(o.id, companyId);
    return newId;
  })();
}

/** The series an invoice gets by default: the series of the company's latest ordinary invoice, otherwise SF. */
export function defaultInvoiceSeries(db: Database.Database, companyId: number) {
  return (db.prepare("SELECT series FROM Sale WHERE companyId=? AND COALESCE(docType,'')<>'KS' AND originalSaleId IS NULL AND COALESCE(series,'')<>'' ORDER BY saleDate DESC, id DESC LIMIT 1").get(companyId) as { series: string } | undefined)?.series ?? 'SF';
}

/** Issues the sales invoice from the document (with its own posting, like a manual invoice) and links them. */
export function invoiceFromOffer(db: Database.Database, companyId: number, id: unknown, input: { series?: unknown; number?: unknown; saleDate?: unknown; payUntil?: unknown }) {
  const o = getOffer(db, companyId, id);
  if (o.status === 'INVOICED') throw new HttpError(409, 'Pagal dokumentą jau išrašyta sąskaita');
  if (o.status === 'REJECTED' || o.status === 'CANCELLED') throw new HttpError(409, 'Atmestas ar atšauktas dokumentas nebeperkeliamas');
  if (!o.clientId) throw new HttpError(409, 'Dokumento klientas ištrintas: pasirinkite klientą iš naujo');
  const saleDate = input.saleDate;
  if (!validTaxDate(saleDate)) throw new HttpError(400, 'Neteisinga sąskaitos data');
  const payUntil = input.payUntil === undefined || input.payUntil === null || input.payUntil === '' ? null : input.payUntil;
  if (payUntil !== null && (!validTaxDate(payUntil) || payUntil < saleDate)) throw new HttpError(400, 'Apmokėjimo terminas ankstesnis už sąskaitos datą');
  const series = typeof input.series === 'string' && input.series.trim() ? input.series.trim().slice(0, 20) : defaultInvoiceSeries(db, companyId);
  return db.transaction(() => {
    const number = typeof input.number === 'string' && input.number.trim() ? input.number.trim() : getNextDocumentNumber(db.prepare('SELECT series, number FROM Sale WHERE companyId=? AND series=?').all(companyId, series), 'number', { seriesKey: 'series', series, defaultWidth: 6 });
    if (db.prepare('SELECT 1 FROM Sale WHERE companyId=? AND series=? AND number=?').get(companyId, series, number)) throw new HttpError(409, 'Sąskaita tokiu numeriu jau yra');
    const { saleId } = createInvoice(companyId, {
      series, number, saleDate, payUntil, statusName: 'Neapmokėta', clientId: o.clientId, clientName: o.clientName, clientCode: o.clientCode, clientVatCode: o.clientVatCode,
      notes: o.notes, items: o.items.map(l => ({ itemName: l.itemName, itemCode: l.itemCode ?? '', quantity: l.quantity, price: l.price, vatRate: l.vatRate, ...(l.taxCode ? { taxCode: l.taxCode } : {}) })),
    });
    db.prepare("UPDATE SalesOffer SET status='INVOICED', saleId=?, updatedAt=datetime('now') WHERE id=? AND companyId=?").run(saleId, o.id, companyId);
    // the quote an order or pro forma came from is settled by the same invoice
    if (o.sourceOfferId) db.prepare("UPDATE SalesOffer SET status='ACCEPTED', updatedAt=datetime('now') WHERE id=? AND companyId=? AND status IN ('DRAFT','SENT')").run(o.sourceOfferId, companyId);
    return { saleId, number: `${series} ${number}` };
  })();
}

/** The document in the invoice print layout, under the title of its kind. */
export function offerDocument(db: Database.Database, companyId: number, id: unknown, requestedLang?: unknown): InvoiceDocument {
  if (requestedLang !== undefined && requestedLang !== null && requestedLang !== '' && !isDocLang(requestedLang)) throw new HttpError(400, 'Nežinoma dokumento kalba (leidžiama: lt, ru, en)');
  const o = getOffer(db, companyId, id);
  const seller = db.prepare('SELECT name,code,vatCode,address,email,bankName,bankIban,bankSwift,isVatPayer FROM Company WHERE id=?').get(companyId) as Party;
  const client = o.clientId ? db.prepare('SELECT name,code,vatCode,address,email,correspondenceEmail,isVatPayer,documentLang FROM Client WHERE id=? AND companyId=?').get(o.clientId, companyId) as (Party & { correspondenceEmail: string | null; documentLang: string | null }) | undefined : undefined;
  const buyer: Party = { name: o.clientName, code: o.clientCode, vatCode: o.clientVatCode, address: client?.address ?? null, email: client?.email ?? null, isVatPayer: client?.isVatPayer ?? (o.clientVatCode ? 1 : 0) };
  if (!seller.name || !buyer.name) throw new HttpError(409, 'Užpildykite pardavėjo ir pirkėjo pavadinimus');
  const logo = companyLogoDataUrl(companyId);
  return {
    lang: resolveDocLang(requestedLang, client?.documentLang), vatMode: o.sellerVatMode, companyId, id: o.id, number: `${o.series} ${o.number}`, date: o.date, dueDate: o.dueDate,
    currency: o.currencyCode, isVatPayer: o.sellerVatMode === 'STANDARD_VAT', ...(logo ? { logo } : {}), seller, buyer, mailTo: client?.correspondenceEmail?.trim() || client?.email?.trim() || '',
    items: o.items.map(l => ({ itemName: l.itemName, quantity: l.quantity, price: l.price, vatRate: l.vatRate, sumWithoutVat: l.sumWithoutVat, sumWithVat: l.sumWithVat })),
    net: o.sumWithoutVat, vat: o.vat, total: o.sumWithVat, offer: { kind: o.kind },
  };
}
