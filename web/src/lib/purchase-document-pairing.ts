import type Database from 'better-sqlite3';
import { getDb } from './db';
import { HttpError } from './errors';
import { parseUblInvoice } from './ubl-invoice';
import { readDocumentFile, NOT_FINAL, confirmDocument, getDocument, isXmlDocument, parseExtracted, publicRow, type ConfirmInput, type PurchaseDocumentRow } from './purchase-recognition';
import { attachDocumentToPurchase } from './purchase-document-attach';

// Documents of one e-mail / upload (a batch) are grouped by purchase: every invoice or credit note is a purchase of its own; a payment receipt,
// a delivery note, a continuation page or a second copy of the invoice waits beside its main document and is attached to the purchase when the
// main document is confirmed. Several purchases in one batch simply stay separate.

export const BATCH_NOTE = 'Gauti kartu — patikrinkite, ar tai tas pats pirkimas';
export type PairRole = 'PAYMENT_RECEIPT' | 'ATTACHMENT';
const DATE_WINDOW_DAYS = 3;
const EPS = 0.01 + 1e-9;
const alnum = (v: string | null | undefined) => (v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// ref = own series+number, referenced = the document this one refers to (delivery note -> invoice number); both optional.
export interface PairFacts { kind: 'INVOICE' | 'CREDIT_NOTE' | 'RECEIPT' | 'OTHER'; code: string; vatCode: string; name: string; gross: number | null; date: string | null; series?: string; number?: string; referenced?: string; cashRegisterNo?: string }

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10) + 'T00:00:00Z') - Date.parse(b.slice(0, 10) + 'T00:00:00Z')) / 86400000;

// Same supplier: the code or VAT code; the normalized name decides only when a side carries no identifying code.
function sameSupplier(a: PairFacts, b: PairFacts): boolean {
  const sameCode = (x: string, y: string) => Boolean(alnum(x)) && alnum(x) === alnum(y);
  if (sameCode(a.code, b.code) || sameCode(a.vatCode, b.vatCode)) return true;
  // Differing identifying codes mean different suppliers.
  const bothCoded = (alnum(a.code) && alnum(b.code)) || (alnum(a.vatCode) && alnum(b.vatCode));
  return !bothCoded && Boolean(alnum(a.name)) && alnum(a.name) === alnum(b.name);
}

// A receipt may be linked automatically only when it is clearly the payment proof of that invoice: it names the invoice, or it is a cash-register /
// card slip (cash register number, or no document number of its own). A receipt with its own number that does not name the invoice is a purchase of its own.
function receiptBelongsTo(invoice: PairFacts, receipt: PairFacts): boolean {
  const invoiceRef = alnum((invoice.series || '') + (invoice.number || ''));
  const own = alnum((receipt.series || '') + (receipt.number || ''));
  if (invoiceRef && (alnum(receipt.referenced) === invoiceRef || own === invoiceRef)) return true;
  return Boolean(alnum(receipt.cashRegisterNo)) || !own;
}

// Pure rule: same supplier, the same gross within 0.01, dates within 3 days, and the receipt names the invoice or is a register/card slip.
export function pairMatches(invoice: PairFacts, receipt: PairFacts): boolean {
  if (!sameSupplier(invoice, receipt)) return false;
  if (!receiptBelongsTo(invoice, receipt)) return false;
  if (invoice.gross === null || receipt.gross === null || Math.abs(Math.abs(invoice.gross) - Math.abs(receipt.gross)) > EPS) return false;
  if (invoice.date && receipt.date && dayDiff(invoice.date, receipt.date) > DATE_WINDOW_DAYS) return false;
  return true;
}

export interface PairLink { mainId: number; childId: number; role: PairRole }

// The decision for the recognized documents of one batch.
//  - Main documents (invoice, credit note) are separate purchases; a second copy of the same invoice (same supplier and number) is an attachment of the first.
//  - A receipt is attached to the invoice it matches, only when that is unambiguous both ways (else a note on the documents involved).
//  - Another document (delivery note, act, page) is attached to the invoice it refers to, or to the only main document of its supplier; else a note.
//  - Unrelated documents get nothing: they are just separate purchases.
export function decidePairing(items: { id: number; facts: PairFacts }[]): { links: PairLink[]; noteIds: number[] } {
  const links: PairLink[] = [];
  const noteIds = new Set<number>();
  const refOf = (f: PairFacts) => alnum((f.series || '') + (f.number || ''));
  const isMain = (f: PairFacts) => f.kind === 'INVOICE' || f.kind === 'CREDIT_NOTE';
  const mains: typeof items = [];
  for (const it of items.filter(i => isMain(i.facts))) {
    const first = refOf(it.facts) ? mains.find(m => refOf(m.facts) === refOf(it.facts) && sameSupplier(m.facts, it.facts)) : undefined;
    if (first) links.push({ mainId: first.id, childId: it.id, role: 'ATTACHMENT' });
    else mains.push(it);
  }
  const invoices = mains.filter(m => m.facts.kind === 'INVOICE');
  const receipts = items.filter(i => i.facts.kind === 'RECEIPT');
  const matches = new Map(receipts.map(r => [r.id, invoices.filter(i => pairMatches(i.facts, r.facts))]));
  for (const r of receipts) {
    const hit = matches.get(r.id) as typeof items;
    if (!hit.length) continue;
    const rivals = receipts.filter(o => (matches.get(o.id) as typeof items).some(i => i.id === hit[0].id));
    if (hit.length === 1 && rivals.length === 1) links.push({ mainId: hit[0].id, childId: r.id, role: 'PAYMENT_RECEIPT' });
    else { noteIds.add(r.id); hit.forEach(i => noteIds.add(i.id)); rivals.forEach(o => noteIds.add(o.id)); }
  }
  if (mains.length) {
    for (const o of items.filter(i => i.facts.kind === 'OTHER')) {
      const refs = [refOf(o.facts), alnum(o.facts.referenced)].filter(Boolean);
      const byRef = mains.find(m => refOf(m.facts) && refs.includes(refOf(m.facts)));
      const sameSup = mains.filter(m => sameSupplier(m.facts, o.facts));
      const target = byRef ?? (sameSup.length === 1 ? sameSup[0] : undefined);
      if (target) links.push({ mainId: target.id, childId: o.id, role: 'ATTACHMENT' });
      else noteIds.add(o.id);
    }
  }
  return { links, noteIds: [...noteIds] };
}

function factsOf(companyId: number, row: PurchaseDocumentRow): PairFacts | null {
  if (isXmlDocument(row)) {
    try {
      const inv = parseUblInvoice(readDocumentFile(companyId, row.id).data.toString('utf8').replace(/^﻿/, '')).invoice;
      if (!inv) return null;
      return { kind: inv.kind === 'credit' ? 'CREDIT_NOTE' : 'INVOICE', code: inv.supplier.regNumber || '', vatCode: inv.supplier.vatCode || '', name: inv.supplier.name || '', gross: inv.totals.gross, date: inv.issueDate, number: inv.number || '' };
    } catch { return null; }
  }
  const x = parseExtracted(row);
  if (!x) return null;
  return { kind: x.docKind, code: x.supplier.code || '', vatCode: x.supplier.vatCode || '', name: x.supplier.name || '', gross: x.totals.gross, date: x.issueDate || null, series: x.series || '', number: x.number || '', referenced: x.referencedDocument || '', cashRegisterNo: x.receipt?.cashRegisterNo || '' };
}

// Re-evaluates one batch (idempotent; called after every recognition). Only recognized, still open documents take part. Splitting a pair
// clears the batchId of the separated documents, so the decision of the person is never undone.
export function pairBatch(companyId: number, batchId: string | null | undefined): void {
  if (!batchId) return;
  const db = getDb();
  db.transaction(() => {
    const all = (db.prepare('SELECT * FROM PurchaseDocument WHERE companyId=? AND batchId=? ORDER BY id').all(companyId, batchId) as PurchaseDocumentRow[]).filter(r => NOT_FINAL.includes(r.status));
    // A group made by the person is never re-decided by the rule: its manual children, their main document and every other child of that main.
    const manualMains = new Set(all.filter(r => r.pairManual && r.pairedWithId).map(r => r.pairedWithId as number));
    const manual = new Set(all.filter(r => manualMains.has(r.id) || (r.pairedWithId !== null && manualMains.has(r.pairedWithId))).map(r => r.id));
    const rows = all.filter(r => !manual.has(r.id));
    const items = rows.flatMap(r => { const facts = factsOf(companyId, r); return facts ? [{ id: r.id, facts }] : []; });
    const clear = db.prepare('UPDATE PurchaseDocument SET pairedWithId=NULL, pairRole=NULL, pairNote=NULL WHERE id=? AND companyId=?');
    for (const i of items) clear.run(i.id, companyId);
    const { links, noteIds } = decidePairing(items);
    for (const l of links) db.prepare('UPDATE PurchaseDocument SET pairedWithId=?, pairRole=? WHERE id=? AND companyId=?').run(l.mainId, l.role, l.childId, companyId);
    for (const id of noteIds) db.prepare('UPDATE PurchaseDocument SET pairNote=? WHERE id=? AND companyId=?').run(BATCH_NOTE, id, companyId);
  })();
}

const OPEN_SQL = "status IN ('NEW','EXTRACTED','FAILED')";
// Existing rows with a link and no role are payment receipts.
const roleOf = (r: { pairRole?: string | null }): PairRole => (r.pairRole === 'ATTACHMENT' ? 'ATTACHMENT' : 'PAYMENT_RECEIPT');
const childrenOf = (companyId: number, mainId: number) => getDb().prepare(`SELECT id, pairManual, pairRole FROM PurchaseDocument WHERE companyId=? AND pairedWithId=? AND ${OPEN_SQL} ORDER BY id`).all(companyId, mainId) as { id: number; pairManual: number | null; pairRole: string | null }[];

// The documents waiting beside a main document (payment receipt and attachments), or the main document a child is paired with, for the review screen.
// `receipt` stays the payment receipt (older callers); `attachments` are the other children; `children` is all of them with their role.
export function pairingOf(companyId: number, id: number) {
  const db = getDb();
  const row = getDocument(companyId, id);
  const children = childrenOf(companyId, id).map(c => {
    const r = getDocument(companyId, c.id);
    const x = parseExtracted(r);
    return { id: r.id, fileName: r.fileName, mimeType: r.mimeType, gross: x?.totals.gross ?? null, supplier: x?.supplier.name ?? null, role: roleOf(c) };
  });
  const receipt = children.find(c => c.role === 'PAYMENT_RECEIPT') ?? null;
  const attachments = children.filter(c => c.role === 'ATTACHMENT');
  // Open documents of the same batch that are not paired with anything: candidates for a manual pair.
  const siblings = row.batchId && !row.pairedWithId && !children.length
    ? (db.prepare(`SELECT id, fileName, mimeType FROM PurchaseDocument WHERE companyId=? AND batchId=? AND id<>? AND ${OPEN_SQL} AND pairedWithId IS NULL
        AND NOT EXISTS (SELECT 1 FROM PurchaseDocument p WHERE p.pairedWithId=PurchaseDocument.id AND p.companyId=PurchaseDocument.companyId) ORDER BY id`).all(companyId, row.batchId, id) as { id: number; fileName: string; mimeType: string }[])
    : [];
  // Other originals of the same purchase (after confirmation: the attached payment receipt or attachments), shown next to this one.
  const related = row.purchaseId
    ? (db.prepare('SELECT id, fileName, mimeType, role FROM PurchaseDocument WHERE companyId=? AND purchaseId=? AND id<>? ORDER BY id').all(companyId, row.purchaseId, id) as { id: number; fileName: string; mimeType: string; role: string | null }[])
    : [];
  return { receipt, attachments, children, pairedWithId: row.pairedWithId, pairRole: row.pairedWithId ? roleOf(row) : null, note: row.pairNote, siblings, related };
}

// The person pairs two open documents of the company: `childId` becomes the payment receipt (or attachment) of `mainId`. No amount comparison
// (the person decides); the link is marked manual so that confirming the main document attaches the child even without recognition data.
// A main document may have several children; a child belongs to one main document only.
export function pairManually(companyId: number, mainId: number, childId: number, role: PairRole = 'PAYMENT_RECEIPT') {
  const db = getDb();
  return db.transaction(() => {
    if (mainId === childId) throw new HttpError(400, 'Dokumento negalima sujungti su pačiu savimi');
    if (role !== 'PAYMENT_RECEIPT' && role !== 'ATTACHMENT') throw new HttpError(400, 'Neteisinga dokumento paskirtis pirkime');
    const main = getDocument(companyId, mainId);
    const child = getDocument(companyId, childId);
    if (!NOT_FINAL.includes(main.status) || !NOT_FINAL.includes(child.status)) throw new HttpError(409, 'Sujungti galima tik dar neapdorotus dokumentus');
    const isChild = (id: number) => Boolean(db.prepare(`SELECT 1 FROM PurchaseDocument WHERE companyId=? AND id=? AND pairedWithId IS NOT NULL AND ${OPEN_SQL}`).get(companyId, id));
    const hasChildren = (id: number) => childrenOf(companyId, id).length > 0;
    if (isChild(mainId) || isChild(childId) || hasChildren(childId)) throw new HttpError(409, 'Vienas iš dokumentų jau sujungtas su kitu — pirmiausia atskirkite');
    db.prepare('UPDATE PurchaseDocument SET pairedWithId=?, pairRole=?, pairNote=NULL, pairManual=1 WHERE id=? AND companyId=?').run(mainId, role, childId, companyId);
    db.prepare('UPDATE PurchaseDocument SET pairNote=NULL WHERE id=? AND companyId=?').run(mainId, companyId);
    return { document: publicRow(getDocument(companyId, mainId)), receipt: publicRow(getDocument(companyId, childId)) };
  })();
}

// Splits a link. Called on a child: that child leaves the batch and becomes an ordinary queue item (the main document too, when it has no other
// children). Called on a main document: all its children are separated.
export function unpairDocument(companyId: number, id: number) {
  const db = getDb();
  return db.transaction(() => {
    const row = getDocument(companyId, id);
    const mainId = row.pairedWithId ?? id;
    const toSplit = row.pairedWithId ? [{ id }] : childrenOf(companyId, mainId);
    if (!toSplit.length) throw new HttpError(404, 'Dokumentas neturi pririšto kvito');
    const split = db.prepare('UPDATE PurchaseDocument SET pairedWithId=NULL, pairRole=NULL, pairNote=NULL, batchId=NULL, pairManual=NULL WHERE companyId=? AND id=?');
    for (const c of toSplit) split.run(companyId, c.id);
    if (!childrenOf(companyId, mainId).length) split.run(companyId, mainId);
    return { document: publicRow(getDocument(companyId, mainId)), receipt: publicRow(getDocument(companyId, toSplit[0].id)), children: toSplit.map(c => publicRow(getDocument(companyId, c.id))) };
  })();
}

export interface PairedReceiptOutcome { attached: boolean; receiptId: number; role?: PairRole; manual?: boolean; reason?: 'MISMATCH' | 'ERROR'; message?: string }

// Confirms the main document and, right after, attaches every waiting child to the new purchase with its role. A payment receipt is attached
// only when it still matches the confirmed purchase (supplier and total); attachments carry no amount, so they need no comparison. A child that
// fails stays in the queue with the note and is reported; it never undoes the confirmed document. `pairedReceipt` is the outcome of the payment
// receipt (as before), `pairedAttachments` the outcomes of the attachments.
export function confirmDocumentWithPair(companyId: number, id: number, userId: number | null, input: ConfirmInput) {
  const db = getDb();
  const children = childrenOf(companyId, id);
  const result = confirmDocument(companyId, id, userId, input);
  if (!children.length) return { ...result, pairedReceipt: null as PairedReceiptOutcome | null, pairedAttachments: [] as PairedReceiptOutcome[] };
  const purchaseId = (result.purchase as { id: number }).id;
  const outcomes: PairedReceiptOutcome[] = children.map(child => {
    const role = roleOf(child);
    const manual = Boolean(child.pairManual);
    try {
      // A manual pair is the explicit decision of the person, and an attachment has no amount to compare: the supplier/total comparison is skipped.
      const attached = attachDocumentToPurchase(companyId, child.id, purchaseId, role, userId, { confirmMismatch: manual || role === 'ATTACHMENT' });
      db.prepare('UPDATE PurchaseDocument SET pairedWithId=NULL, pairRole=NULL, pairNote=NULL, pairManual=NULL WHERE id=? AND companyId=?').run(child.id, companyId);
      const outcome: PairedReceiptOutcome = { attached: true, receiptId: child.id, role, ...(manual ? { manual: true } : {}) };
      return Object.assign(outcome, { enriched: attached.enriched, settlement: attached.settlement });
    } catch (error) {
      const mismatch = (error as { mismatch?: unknown }).mismatch;
      releaseChild(db, companyId, child.id);
      return mismatch
        ? { attached: false, receiptId: child.id, role, reason: 'MISMATCH' as const }
        : { attached: false, receiptId: child.id, role, reason: 'ERROR' as const, message: error instanceof Error ? error.message : 'Klaida' };
    }
  });
  return { ...result, pairedReceipt: outcomes.find(o => o.role === 'PAYMENT_RECEIPT') ?? null, pairedAttachments: outcomes.filter(o => o.role === 'ATTACHMENT') };
}

// The child returns to the queue as an ordinary item with the note to check it.
function releaseChild(db: Database.Database, companyId: number, childId: number) {
  db.prepare('UPDATE PurchaseDocument SET pairedWithId=NULL, pairRole=NULL, pairNote=?, pairManual=NULL WHERE id=? AND companyId=?').run(BATCH_NOTE, childId, companyId);
}
