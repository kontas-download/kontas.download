import type Database from 'better-sqlite3';
import { withDocuments } from './purchase-document-attach';
import type { RemainderPart } from './bank-remainder-split';

export interface LinkedDocument { label: string; href: string }

/** Bank rows of a company, newest first, each with the linked amount and links that open the linked documents. */
export function bankRows(db: Database.Database, companyId: number) {
  const links = db.prepare(`SELECT p.bankTransactionId txn, p.amount, p.saleId, p.purchaseId, TRIM(COALESCE(s.series,b.series,'')||' '||COALESCE(s.number,b.number,'')) label, substr(b.purchaseDate,1,10) purchaseDate
    FROM PaymentAllocation p LEFT JOIN Sale s ON s.id=p.saleId LEFT JOIN Purchase b ON b.id=p.purchaseId WHERE p.companyId=@c
    UNION ALL SELECT b.reimbursedTransactionId, b.sumWithVat, NULL, b.id, TRIM(COALESCE(b.series,'')||' '||COALESCE(b.number,'')), substr(b.purchaseDate,1,10)
    FROM Purchase b WHERE b.companyId=@c AND b.reimbursedTransactionId IS NOT NULL`).all({ c: companyId }) as { txn: number; amount: number; saleId: number | null; purchaseId: number | null; label: string; purchaseDate: string | null }[];
  const originals = new Map(withDocuments(db, companyId, [...new Set(links.flatMap(l => l.purchaseId ?? []))].map(id => ({ id }))).map(p => [p.id, p.documentId]));
  const foreign = new Set((db.prepare('SELECT purchaseId FROM PurchaseForeignAmount WHERE companyId=?').all(companyId) as { purchaseId: number }[]).map(r => r.purchaseId));
  const byRow = new Map<number, { allocated: number; documents: LinkedDocument[]; foreignLink: boolean }>();
  for (const l of links) {
    const row = byRow.get(l.txn) ?? byRow.set(l.txn, { allocated: 0, documents: [], foreignLink: false }).get(l.txn)!;
    row.allocated += l.amount;
    if (l.purchaseId && foreign.has(l.purchaseId)) row.foreignLink = true;
    // our own invoice: its PDF; a purchase: the uploaded original, or its card when there is no file
    const original = l.purchaseId ? originals.get(l.purchaseId) : null;
    const href = l.saleId ? `/api/invoices/${l.saleId}/pdf` : original ? `/api/purchase-documents/${original}/file` : `/purchases?from=${l.purchaseDate}&to=${l.purchaseDate}&open=${l.purchaseId}`;
    if (!row.documents.some(d => d.href === href)) row.documents.push({ label: l.label || '#' + (l.saleId ?? l.purchaseId), href });
  }
  const rows = db.prepare('SELECT * FROM BankTransaction WHERE companyId = ? ORDER BY date DESC, id DESC').all(companyId) as any[];
  // What a person already booked from the remainder: the accounts and signed amounts (an exchange gain is negative).
  const booked = new Map<number, RemainderPart[]>();
  for (const e of db.prepare("SELECT sourceId, debitAccount d, creditAccount c, amount FROM GeneralEntry WHERE companyId=? AND sourceType='BANK_REMAINDER' ORDER BY id").all(companyId) as { sourceId: number; d: string; c: string; amount: number }[])
    (booked.get(e.sourceId) ?? booked.set(e.sourceId, []).get(e.sourceId)!).push(e.c === '4430' ? { account: e.d, amount: e.amount } : { account: e.c, amount: -e.amount });
  // Remainder of a card line paid in a foreign currency: exchange-rate difference / bank fee that a person still books (never booked automatically).
  return rows.map(t => {
    const row = byRow.get(t.id);
    const remainderParts = booked.get(t.id) ?? [];
    const allocated = Math.round(((row?.allocated ?? 0) + remainderParts.reduce((sum, p) => sum + p.amount, 0)) * 100) / 100;
    const rest = Math.round((Math.abs(Number(t.sum)) - allocated) * 100) / 100;
    return { ...t, documents: [] as LinkedDocument[], ...row, allocated, remainderParts, foreignRemainder: row?.foreignLink && rest > 0 ? rest : null as number | null };
  });
}
