import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { taxMode } from './tax';
import { calculateLine, totalLines } from './money';
import { validateBody } from './validation';
import { assertRatesMatch, originalRates } from './credit-rules';
import { inheritCreditCodes } from './tax-line-codes';
import { getNextDocumentNumber } from './numbering';

// Debit notes (debetinės PVM sąskaitos faktūros, i.SAF InvoiceType DS) raise the value of an issued sales invoice: a price rise,
// an extra charge, a quantity delivered on top. Storage: a Sale with positive amounts linked to the original by originalSaleId,
// docType kept 'SF' (the column allows only SF and KS; widening it would mean rebuilding the Sale table). So:
//   credit note = docType 'KS';  debit note = originalSaleId set and docType not 'KS'  (see isDebitNote / saleKindSql).
// Like credit notes, a debit note nets into its original: the amount due and the payment cap of the original include it, so the
// customer's payment is linked to the original invoice, and the debit note itself is never paid directly (trigger below).
// Stock is not moved: a debit note corrects the value; goods delivered on top are invoiced with a new invoice.
export const isDebitNote = (s: { docType?: string | null; originalSaleId?: number | null }) => s.originalSaleId != null && s.docType !== 'KS';
/** SQL expression of the document kind of a Sale row: SF, KS or DS. `alias` is the table alias with its dot, e.g. 's.'. */
export const saleKindSql = (alias = '') => `CASE WHEN ${alias}originalSaleId IS NOT NULL AND COALESCE(${alias}docType,'SF')<>'KS' THEN 'DS' ELSE COALESCE(${alias}docType,'SF') END`;

const VERSION = '2026-12-debit-notes-v1';
export function migrateDebitNotes(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TRIGGER IF NOT EXISTS debit_note_not_paid_allocation BEFORE INSERT ON PaymentAllocation
        WHEN NEW.saleId IS NOT NULL AND (SELECT originalSaleId FROM Sale WHERE id=NEW.saleId AND COALESCE(docType,'SF')<>'KS') IS NOT NULL
        BEGIN SELECT RAISE(ABORT,'Debit notes are paid through the original invoice'); END;
      CREATE TRIGGER IF NOT EXISTS debit_note_not_paid_settlement BEFORE INSERT ON ManualSettlement
        WHEN NEW.saleId IS NOT NULL AND (SELECT originalSaleId FROM Sale WHERE id=NEW.saleId AND COALESCE(docType,'SF')<>'KS') IS NOT NULL
        BEGIN SELECT RAISE(ABORT,'Debit notes are paid through the original invoice'); END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}

interface Original { id: number; series: string | null; number: string; saleDate: string; payUntil: string | null; docType: string | null; originalSaleId: number | null; clientId: number | null; clientName: string | null; clientCode: string | null; clientVatCode: string | null; sellerVatMode: string | null; sellerIsVatPayer: number | null; currencyCode: string; warehouseName: string | null }

export function nextDebitNumber(db: Database.Database, companyId: number, series = 'DS') {
  return getNextDocumentNumber(db.prepare('SELECT series, number FROM Sale WHERE companyId=? AND series=?').all(companyId, series), 'number', { seriesKey: 'series', series, defaultWidth: 6 });
}

/** Issues a debit note against a sales invoice. Lines are the increase (positive), with the VAT rates of the original. */
export function createDebitNote(db: Database.Database, companyId: number, originalId: number, body: Record<string, unknown>) {
  const original = db.prepare('SELECT id,series,number,saleDate,payUntil,docType,originalSaleId,clientId,clientName,clientCode,clientVatCode,sellerVatMode,sellerIsVatPayer,currencyCode,warehouseName FROM Sale WHERE id=? AND companyId=?').get(originalId, companyId) as Original | undefined;
  if (!original) throw new HttpError(404, 'Įrašas nerastas');
  if (original.docType === 'KS' || original.originalSaleId != null) throw new HttpError(400, 'Koreguoti galima tik pirminę sąskaitą, ne kreditinį ar debetinį dokumentą');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 500) throw new HttpError(400, 'Nurodykite koregavimo priežastį (iki 500 simbolių)');
  const mode = taxMode(original.sellerVatMode as never, original.sellerIsVatPayer);
  if (Array.isArray(body.items) && mode !== 'STANDARD_VAT') {
    if (body.items.some((item: { vatRate?: unknown }) => item && Number(item.vatRate ?? 0) !== 0)) throw new HttpError(400, 'Esant režimui be PVM arba SVS, koregavime PVM skaičiuoti negalima');
    body.items = body.items.map((item: object) => ({ ...item, vatRate: 0 }));
  }
  const series = typeof body.series === 'string' && body.series.trim() ? body.series.trim().slice(0, 20) : 'DS';
  if (body.number === undefined || body.number === null || body.number === '') body.number = nextDebitNumber(db, companyId, series);
  validateBody(body, 'invoices', companyId);
  const { number, saleDate } = body as { number: string; saleDate: string };
  const items = body.items as { itemName?: string; itemCode?: string; quantity: number; price: number; vatRate: number }[];
  if (saleDate < original.saleDate) throw new HttpError(400, 'Koregavimo data negali būti ankstesnė už pirminės sąskaitos datą');
  const payUntil = body.payUntil === undefined || body.payUntil === null || body.payUntil === '' ? null : String(body.payUntil);
  if (payUntil !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(payUntil) || payUntil < saleDate)) throw new HttpError(400, 'Apmokėjimo terminas ankstesnis už sąskaitos datą');
  assertRatesMatch(originalRates(db, 'SaleItem', 'saleId', original.id), items);
  const { sumWithoutVat, sumWithVat, vat } = totalLines(items);
  if (sumWithVat <= 0 && sumWithoutVat <= 0) throw new HttpError(400, 'Debetinio dokumento suma turi būti teigiama');
  return db.transaction(() => {
    const saleId = Number(db.prepare(`INSERT INTO Sale (companyId, series, number, saleDate, payUntil, statusName, warehouseName, clientId, clientName, clientCode, clientVatCode, sumWithoutVat, vat, sumWithVat, currencyCode, notes, sellerIsVatPayer, sellerVatMode, docType, originalSaleId, correctionReason, createdAt)
      VALUES (?, ?, ?, ?, ?, 'Debetinė', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SF', ?, ?, datetime('now'))`).run(
      companyId, series, String(number).trim(), saleDate, payUntil, original.warehouseName || 'Pagrindinis', original.clientId, original.clientName, original.clientCode, original.clientVatCode,
      sumWithoutVat, vat, sumWithVat, original.currencyCode || 'EUR', reason, mode !== 'NON_VAT' ? 1 : 0, mode, original.id, reason).lastInsertRowid);
    const insertItem = db.prepare('INSERT INTO SaleItem (saleId, itemName, itemCode, quantity, price, priceWithVat, vatRate, sumWithoutVat, sumWithVat, warehouseName) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const it of items) {
      const line = calculateLine(it);
      insertItem.run(saleId, it.itemName || 'Paslauga', it.itemCode || null, line.qty, line.price, line.lineWithVat / line.qty, line.vatRate, line.lineNoVat, line.lineWithVat, original.warehouseName || 'Pagrindinis');
    }
    // the i.SAF codes of the original lines where they are unambiguous; the rest is reported
    return { saleId, missingTaxCodes: inheritCreditCodes(db, companyId, 'SALE', original.id, saleId, 'DS') };
  })();
}
