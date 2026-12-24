import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { todayVilnius } from './dates';
import { BOOKED_REMAINDER } from './bank-remainder-split';

export interface OpenDocument { kind: 'SALE' | 'PURCHASE'; id: number; label: string; date: string; clientCode: string; clientName: string; due: number; paid: number; balance: number; }
export interface Suggestion { bankTransactionId: number; kind: 'SALE' | 'PURCHASE'; documentId: number; label: string; amount: number; confidence: 'high' | 'medium'; reasons: string[]; }
const cents = (value: number) => Math.round(value * 100);
const key = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9а-я]+/g, '');
const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9а-я]+/g, ' ').trim();

// Invoices taken over as paid (entered before payment tracking, flag "Apmokėta") have no payment linked and count as settled.
const TAKEN_OVER_SQL = `(COALESCE(s.statusName,'')='Apmokėta' AND datetime(COALESCE(s.createdAt,'1970-01-01')) < COALESCE((SELECT datetime(appliedAt) FROM AppMigration WHERE version='2026-10-bank-payments-v1'),'1970-01-01'))`;
const FIRST_DEBIT_SQL = "(SELECT MIN(c.saleDate) FROM Sale c WHERE c.originalSaleId=s.id AND COALESCE(c.docType,'SF')<>'KS')";
// A debit note issued later to such an invoice is still owed. What was settled before it is the original with its credit notes, less
// the payments of that time that have been linked since (they are counted as payments); everything linked later pays the debit note.
const SETTLED_BEFORE_SQL = `(CASE WHEN ${FIRST_DEBIT_SQL} IS NOT NULL AND ${TAKEN_OVER_SQL} THEN MAX(0, ROUND(s.sumWithVat
      + COALESCE((SELECT SUM(c.sumWithVat) FROM Sale c WHERE c.originalSaleId=s.id AND c.docType='KS'),0)
      - COALESCE((SELECT SUM(a.amount) FROM PaymentAllocation a JOIN BankTransaction t ON t.id=a.bankTransactionId WHERE a.saleId=s.id AND substr(t.date,1,10) < ${FIRST_DEBIT_SQL}),0)
      - COALESCE((SELECT SUM(m.amount) FROM ManualSettlement m WHERE m.saleId=s.id AND substr(m.date,1,10) < ${FIRST_DEBIT_SQL}),0),2)) ELSE 0 END)`;

export function openDocuments(db: Database.Database, companyId: number): OpenDocument[] {
  const sales = db.prepare(`SELECT s.id, TRIM(COALESCE(s.series,'')||' '||COALESCE(s.number,'')) label, s.saleDate date, COALESCE(s.clientCode,'') clientCode, COALESCE(s.clientName,'') clientName,
      ROUND(s.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Sale c WHERE c.originalSaleId=s.id),0),2) due,
      ROUND(COALESCE((SELECT SUM(amount) FROM PaymentAllocation WHERE saleId=s.id),0)+COALESCE((SELECT SUM(amount) FROM ManualSettlement WHERE saleId=s.id),0)+${SETTLED_BEFORE_SQL},2) paid
    FROM Sale s WHERE s.companyId=? AND COALESCE(s.docType,'SF')='SF' AND s.originalSaleId IS NULL
      AND (COALESCE(s.statusName,'')<>'Apmokėta'
        OR datetime(COALESCE(s.createdAt,'1970-01-01')) >= COALESCE((SELECT datetime(appliedAt) FROM AppMigration WHERE version='2026-10-bank-payments-v1'),'1970-01-01')
        OR EXISTS(SELECT 1 FROM PaymentAllocation a WHERE a.saleId=s.id)
        OR ${FIRST_DEBIT_SQL} IS NOT NULL
        OR EXISTS(SELECT 1 FROM ManualSettlement m WHERE m.saleId=s.id))`).all(companyId) as Omit<OpenDocument, 'kind' | 'balance'>[];
  const purchases = db.prepare(`SELECT p.id, TRIM(COALESCE(p.series,'')||' '||COALESCE(p.number,'')) label, p.purchaseDate date, COALESCE(p.clientCode,'') clientCode, COALESCE(p.clientName,'') clientName,
      ROUND(p.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Purchase c WHERE c.originalPurchaseId=p.id),0),2) due, ROUND(COALESCE((SELECT SUM(amount) FROM PaymentAllocation WHERE purchaseId=p.id),0)+COALESCE((SELECT SUM(amount) FROM ManualSettlement WHERE purchaseId=p.id),0),2) paid
    FROM Purchase p WHERE p.companyId=? AND COALESCE(p.docType,'SF')='SF' AND p.personAccount IS NULL`).all(companyId) as Omit<OpenDocument, 'kind' | 'balance'>[]; // paid by a person: the debt is to them, not to the supplier
  const open = (kind: 'SALE' | 'PURCHASE') => (d: Omit<OpenDocument, 'kind' | 'balance'>) => ({ ...d, kind, balance: (cents(d.due) - cents(d.paid)) / 100 });
  return [...sales.map(open('SALE')), ...purchases.map(open('PURCHASE'))].filter(d => d.balance > 0);
}

// Documents where linked money exceeds what is due (for example a credit note issued after the invoice was paid): a refund is owed.
export function overpaidDocuments(db: Database.Database, companyId: number) {
  const sales = db.prepare(`SELECT 'SALE' kind, s.id, TRIM(COALESCE(s.series,'')||' '||COALESCE(s.number,'')) label, COALESCE(s.clientName,'') clientName,
      ROUND(COALESCE((SELECT SUM(amount) FROM PaymentAllocation WHERE saleId=s.id),0)+COALESCE((SELECT SUM(amount) FROM ManualSettlement WHERE saleId=s.id),0) - (s.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Sale c WHERE c.originalSaleId=s.id),0)),2) excess
    FROM Sale s WHERE s.companyId=? AND COALESCE(s.docType,'SF')='SF' AND s.originalSaleId IS NULL`).all(companyId) as { kind: string; id: number; label: string; clientName: string; excess: number }[];
  const purchases = db.prepare(`SELECT 'PURCHASE' kind, p.id, TRIM(COALESCE(p.series,'')||' '||COALESCE(p.number,'')) label, COALESCE(p.clientName,'') clientName,
      ROUND(COALESCE((SELECT SUM(amount) FROM PaymentAllocation WHERE purchaseId=p.id),0)+COALESCE((SELECT SUM(amount) FROM ManualSettlement WHERE purchaseId=p.id),0) - (p.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Purchase c WHERE c.originalPurchaseId=p.id),0)),2) excess
    FROM Purchase p WHERE p.companyId=? AND COALESCE(p.docType,'SF')='SF'`).all(companyId) as { kind: string; id: number; label: string; clientName: string; excess: number }[];
  return [...sales, ...purchases].filter(r => r.excess > 0.004);
}

export function unallocatedTransactions(db: Database.Database, companyId: number) {
  const rows = db.prepare(`SELECT t.id, t.date, t.sum, COALESCE(t.clientName,'') clientName, COALESCE(t.clientCode,'') clientCode, COALESCE(t.number,'') number, COALESCE(t.notes,'') notes,
      ROUND(ABS(t.sum) - COALESCE((SELECT SUM(amount) FROM PaymentAllocation WHERE bankTransactionId=t.id),0) - ${BOOKED_REMAINDER},2) remaining
    FROM BankTransaction t WHERE t.companyId=? AND t.sum<>0 AND COALESCE(NULLIF(t.counterAccount,''),CASE WHEN t.sum>0 THEN '2410' ELSE '4430' END)=CASE WHEN t.sum>0 THEN '2410' ELSE '4430' END ORDER BY t.date, t.id`).all(companyId) as { id: number; date: string; sum: number; clientName: string; clientCode: string; number: string; notes: string; remaining: number }[];
  return rows.filter(t => t.remaining > 0.004);
}

// A document number counts only as a whole token: "SF 12" must not match "SF 123". Leading zeros and separators are ignored.
// A purely numeric number needs at least 5 digits, otherwise years, amounts and codes would match.
export function numberPattern(label: string): RegExp | null {
  const parts = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]+|\d+/g);
  if (!parts) return null;
  // Without any non-zero digit the pattern would match any standalone series word ("PARD", "SF 0").
  if (!parts.some(part => /^\d+$/.test(part) && /[1-9]/.test(part))) return null;
  if (parts.length === 1 && /^\d+$/.test(parts[0]) && parts[0].replace(/^0+/, '').length < 5) return null;
  const body = parts.map(part => /^\d+$/.test(part) ? '0*' + part.replace(/^0+/, '') : part).join('[^a-z0-9]*');
  const last = parts[parts.length - 1];
  // A long enough number is distinctive on its own, even when the payer left out the series.
  const bare = /^\d+$/.test(last) && last.replace(/^0+/, '').length >= 5 ? '|0*' + last.replace(/^0+/, '') : '';
  return new RegExp('(?<![a-z0-9])(?:' + body + bare + ')(?![a-z0-9])(?![.,]\\d)');
}
const plain = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Incoming payments that name their invoices: every invoice found by number (one or several) and together exactly the amount received.
// Also covers invoices taken over as paid, which have no payment linked yet: linking only records which payment it was, the ledger does not change.
function namedInvoices(db: Database.Database, companyId: number) {
  const sales = db.prepare(`SELECT s.id, TRIM(COALESCE(s.series,'')||' '||COALESCE(s.number,'')) label, TRIM(COALESCE(s.number,'')) number, date(s.saleDate) date,
      ROUND(s.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Sale c WHERE c.originalSaleId=s.id),0)
        - COALESCE((SELECT SUM(amount) FROM PaymentAllocation WHERE saleId=s.id),0) - COALESCE((SELECT SUM(amount) FROM ManualSettlement WHERE saleId=s.id),0),2) fullBalance, ${SETTLED_BEFORE_SQL} settledBefore
    FROM Sale s WHERE s.companyId=? AND COALESCE(s.docType,'SF')='SF' AND s.originalSaleId IS NULL`).all(companyId) as { id: number; label: string; number: string; date: string; fullBalance: number; settledBefore: number }[];
  // A number written with its leading zeros ("000612") is distinctive enough without the series; the exact total is required as well.
  const docs = sales.map(d => ({ ...d, balance: d.settledBefore > 0 ? d.settledBefore : d.fullBalance })).filter(d => d.balance > 0).map(d => ({ ...d, left: cents(d.balance), pattern: numberPattern(d.label), padded: /^0\d{4,}$/.test(d.number) ? new RegExp(`(?<![a-z0-9])${d.number}(?![a-z0-9])(?![.,][0-9])`) : null }));
  return (text: string, amount: number) => {
    const hits = docs.filter(d => d.left > 0 && (d.pattern?.test(text) || d.padded?.test(text)));
    if (!hits.length || hits.reduce((sum, d) => sum + d.left, 0) !== amount) return [];
    return hits.map(d => { const part = d.left; d.left = 0; return { id: d.id, label: d.label, amount: part }; });
  };
}

// Suggestions are never applied automatically. "high" = the invoice number as a whole token and the exact balance both match,
// and no other document ties with it. A payment already suggested for a document reduces that document's balance for later rows.
export function suggestMatches(db: Database.Database, companyId: number): Suggestion[] {
  const docs = openDocuments(db, companyId).map(d => ({ ...d, left: cents(d.balance), pattern: numberPattern(d.label) }));
  const out: Suggestion[] = [];
  const named = namedInvoices(db, companyId);
  for (const t of unallocatedTransactions(db, companyId)) {
    const haystack = plain([t.clientName, t.number, t.notes].join(' '));
    const invoices = t.sum > 0 ? named(plain(t.notes), cents(t.remaining)) : [];
    if (invoices.length) {
      for (const i of invoices) {
        const doc = docs.find(d => d.kind === 'SALE' && d.id === i.id);
        if (doc) doc.left = 0;
        out.push({ bankTransactionId: t.id, kind: 'SALE', documentId: i.id, label: i.label, amount: i.amount / 100, confidence: 'high', reasons: ['dokumento numeris mokėjimo paskirtyje', invoices.length > 1 ? 'sąskaitų suma lygi gautai sumai' : 'suma lygi dokumento likučiui'] });
      }
      continue;
    }
    const compact = key([t.clientName, t.number, t.notes].join(' '));
    const words = fold([t.clientName, t.notes].join(' '));
    const wanted = t.sum > 0 ? 'SALE' : 'PURCHASE';
    const remaining = cents(t.remaining);
    const scored: { doc: (typeof docs)[number]; score: number; numberHit: boolean; exact: boolean; reasons: string[] }[] = [];
    for (const d of docs.filter(x => x.kind === wanted && x.left > 0)) {
      const reasons: string[] = [];
      let score = 0;
      const numberHit = Boolean(d.pattern && d.pattern.test(haystack));
      if (numberHit) { score += 2; reasons.push('dokumento numeris mokėjimo paskirtyje'); }
      const exact = remaining === d.left;
      if (exact) { score += 2; reasons.push('suma lygi dokumento likučiui'); }
      const partyHit = (d.clientCode.length >= 4 && compact.includes(key(d.clientCode))) || (fold(d.clientName).length >= 5 && words.includes(fold(d.clientName)));
      if (partyHit) { score += 1; reasons.push('sutampa kontrahentas'); }
      if (numberHit || (exact && partyHit)) scored.push({ doc: d, score, numberHit, exact, reasons });
    }
    if (!scored.length) continue;
    scored.sort((a, b) => b.score - a.score || a.doc.date.localeCompare(b.doc.date) || a.doc.id - b.doc.id);
    const best = scored[0];
    const ambiguous = scored.length > 1 && scored[1].score === best.score;
    const amount = Math.min(remaining, best.doc.left);
    best.doc.left -= amount;
    out.push({ bankTransactionId: t.id, kind: best.doc.kind, documentId: best.doc.id, label: best.doc.label, amount: amount / 100, confidence: best.numberHit && best.exact && !ambiguous ? 'high' : 'medium', reasons: ambiguous ? [...best.reasons, 'yra kitas dokumentas su tokiu pačiu atitikimu: pasirinkite rankiniu būdu'] : best.reasons });
  }
  return out;
}

export function allocatePayment(db: Database.Database, companyId: number, input: { bankTransactionId: number; kind: 'SALE' | 'PURCHASE'; documentId: number; amount: number }) {
  if (!Number.isSafeInteger(input.bankTransactionId) || !Number.isSafeInteger(input.documentId) || !['SALE', 'PURCHASE'].includes(input.kind)) throw new HttpError(400, 'Neteisingi priskyrimo duomenys');
  if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0 || Math.abs(Math.round(input.amount * 100) - input.amount * 100) > 1e-6) throw new HttpError(400, 'Priskyrimo suma turi būti teigiama (iki dviejų skaitmenų po kablelio)');
  if (input.kind === 'PURCHASE' && db.prepare('SELECT 1 FROM Purchase WHERE id=? AND companyId=? AND personAccount IS NOT NULL').get(input.documentId, companyId)) throw new HttpError(409, 'Pirkimas apmokėtas asmens lėšomis: jo nereikia susieti su įmonės banko operacija, pažymėkite kompensavimą');
  try {
    const res = db.prepare('INSERT INTO PaymentAllocation(companyId,bankTransactionId,saleId,purchaseId,amount,createdAt) VALUES(?,?,?,?,?,?)')
      .run(companyId, input.bankTransactionId, input.kind === 'SALE' ? input.documentId : null, input.kind === 'PURCHASE' ? input.documentId : null, input.amount, Date.now());
    return Number(res.lastInsertRowid);
  } catch (error) {
    const message = (error as Error).message || '';
    if (message === 'Payment company mismatch') throw new HttpError(409, 'Mokėjimas arba dokumentas nerastas');
    if (message.startsWith('Payment direction')) throw new HttpError(409, 'Gaunamąjį mokėjimą galima susieti tik su pardavimo sąskaita, išeinantįjį — su pirkimu');
    if (message.startsWith('Credit notes')) throw new HttpError(409, 'Kreditinio dokumento apmokėti negalima');
    if (message.startsWith('Debit notes')) throw new HttpError(409, 'Kreditinio ar debetinio dokumento mokėjimas susiejamas su pirmine sąskaita.');
    if (message === 'Payment exceeds invoice balance') throw new HttpError(409, 'Suma viršija dokumento likutį');
    if (message === 'Bank transaction already classified') throw new HttpError(409, 'Banko operacija jau priskirta kitai paskirčiai');
    if (message === 'Payment exceeds bank transaction') throw new HttpError(409, 'Suma viršija banko operacijos likutį');
    throw error;
  }
}

// Counter account of a settlement outside the bank: cash goes to the cash desk (272); an offset or another way needs the account the money or debt moved to.
export function settleManually(db: Database.Database, companyId: number, input: { kind: 'SALE' | 'PURCHASE'; documentId: number; method: string; date?: string; note?: string; amount?: number; account?: string }) {
  if (!['SALE', 'PURCHASE'].includes(input.kind) || !Number.isSafeInteger(input.documentId)) throw new HttpError(400, 'Neteisingi duomenys');
  if (!['CASH', 'OFFSET', 'OTHER'].includes(input.method)) throw new HttpError(400, 'Būdas: CASH, OFFSET arba OTHER');
  const date = input.date ?? todayVilnius();
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new HttpError(400, 'Neteisinga data');
  let counter = '272';
  if (input.method !== 'CASH') {
    counter = typeof input.account === 'string' ? input.account.trim() : '';
    if (!/^\d{3,6}$/.test(counter) || !db.prepare('SELECT 1 FROM ChartOfAccount WHERE code=?').get(counter)) throw new HttpError(400, 'Įskaitymui ar kitam būdui nurodykite esamą sąskaitą iš sąskaitų plano');
    if (counter === (input.kind === 'SALE' ? '2410' : '4430')) throw new HttpError(400, 'Nurodykite korespondentinę sąskaitą, kuri skiriasi nuo dokumento atsiskaitymų sąskaitos');
  }
  return db.transaction(() => {
    const doc = openDocuments(db, companyId).find(d => d.kind === input.kind && d.id === input.documentId);
    if (!doc) throw new HttpError(409, 'Pagal dokumentą nėra likučio apmokėti');
    if (date < doc.date.slice(0, 10)) throw new HttpError(400, 'Apmokėjimo data negali būti ankstesnė už dokumento datą');
    const amount = input.amount === undefined ? doc.balance : input.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) throw new HttpError(400, 'Suma turi būti teigiama (iki dviejų skaitmenų po kablelio)');
    let id: number;
    try {
      const res = db.prepare('INSERT INTO ManualSettlement(companyId,saleId,purchaseId,amount,date,method,note,createdAt) VALUES(?,?,?,?,?,?,?,?)')
        .run(companyId, input.kind === 'SALE' ? input.documentId : null, input.kind === 'PURCHASE' ? input.documentId : null, amount, date, input.method, (input.note || '').slice(0, 500) || null, Date.now());
      id = Number(res.lastInsertRowid);
    } catch (error) {
      if ((error as Error).message === 'Payment exceeds invoice balance') throw new HttpError(409, 'Suma viršija dokumento likutį');
      throw error;
    }
    // Same journal effect as the matching bank movement: receivable (2410) or payable (4430) is cleared against cash or the chosen account. The journal brings period locks and audit.
    const [debit, credit] = input.kind === 'SALE' ? [counter, '2410'] : ['4430', counter];
    db.prepare("INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,clientName,description,sourceType,sourceId) VALUES(?,?,?,?,?,?,?,?,'SETTLEMENT',?)")
      .run(companyId, date, doc.label, debit, credit, amount, doc.clientName || null, `Apmokėjimas ne per banką (${input.method === 'CASH' ? 'grynieji' : input.method === 'OFFSET' ? 'įskaitymas' : 'kita'})${input.note ? ': ' + input.note.slice(0, 200) : ''}`, id);
    return id;
  })();
}

export interface SalePayment { method: 'BANK' | 'CASH' | 'OFFSET' | 'OTHER'; date: string; amount: number; /** id of the ManualSettlement, null for a bank payment */ settlementId: number | null }

/** How and when each sales invoice was paid: linked bank payments and manual settlements, oldest first. Invoices taken over as paid have none. */
export function salePayments(db: Database.Database, companyId: number, saleId: number | null = null): Map<number, SalePayment[]> {
  const rows = db.prepare(`SELECT a.saleId, 'BANK' method, substr(t.date,1,10) date, a.amount, NULL settlementId FROM PaymentAllocation a JOIN BankTransaction t ON t.id=a.bankTransactionId WHERE a.companyId=@c AND a.saleId IS NOT NULL AND (@s IS NULL OR a.saleId=@s)
    UNION ALL SELECT saleId, method, substr(date,1,10), amount, id FROM ManualSettlement WHERE companyId=@c AND saleId IS NOT NULL AND (@s IS NULL OR saleId=@s) ORDER BY 3`).all({ c: companyId, s: saleId }) as (SalePayment & { saleId: number })[];
  const out = new Map<number, SalePayment[]>();
  for (const { saleId: id, ...p } of rows) (out.get(id) ?? out.set(id, []).get(id)!).push(p);
  return out;
}

// Manual payment status of a sales invoice from the invoice list. Paid: the open balance is settled like cash at the till (journal entry included).
// Unpaid: manual settlements and their journal entries are removed; money linked from the bank must be unlinked in the bank page instead.
export function setSalePaymentStatus(db: Database.Database, companyId: number, saleId: number, status: 'paid' | 'unpaid', date?: string) {
  if (status !== 'paid' && status !== 'unpaid') throw new HttpError(400, 'Neteisingi duomenys');
  if (date !== undefined && date > todayVilnius()) throw new HttpError(400, 'Apmokėjimo data negali būti ateityje');
  const sale = db.prepare("SELECT id, COALESCE(docType,'SF') AS docType, originalSaleId FROM Sale WHERE id=? AND companyId=?").get(saleId, companyId) as { id: number; docType: string; originalSaleId: number | null } | undefined;
  if (!sale) throw new HttpError(404, 'Įrašas nerastas');
  if (sale.docType !== 'SF') throw new HttpError(409, 'Kreditinio dokumento apmokėjimo būsena nekeičiama');
  if (sale.originalSaleId != null) throw new HttpError(409, 'Debetinio dokumento apmokėjimo būsena nekeičiama');
  db.transaction(() => {
    if (status === 'paid') {
      if (openDocuments(db, companyId).some(d => d.kind === 'SALE' && d.id === saleId)) settleManually(db, companyId, { kind: 'SALE', documentId: saleId, method: 'CASH', date });
      db.prepare("UPDATE Sale SET statusName='Apmokėta' WHERE id=? AND companyId=?").run(saleId, companyId);
      return;
    }
    const bank = db.prepare('SELECT COUNT(*) AS n FROM PaymentAllocation WHERE saleId=?').get(saleId) as { n: number };
    if (bank.n > 0) throw new HttpError(409, 'Sąskaita apmokėta per banko operaciją: atsiekite mokėjimą puslapyje „Bankas“.');
    for (const row of db.prepare('SELECT id FROM ManualSettlement WHERE saleId=? AND companyId=?').all(saleId, companyId) as { id: number }[]) {
      db.prepare("DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='SETTLEMENT' AND sourceId=?").run(companyId, row.id);
      db.prepare('DELETE FROM ManualSettlement WHERE id=? AND companyId=?').run(row.id, companyId);
    }
    db.prepare("UPDATE Sale SET statusName='Neapmokėta' WHERE id=? AND companyId=?").run(saleId, companyId);
  })();
  return db.prepare('SELECT * FROM Sale WHERE id=? AND companyId=?').get(saleId, companyId);
}
