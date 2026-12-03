import type Database from 'better-sqlite3';
import { withDocuments } from './purchase-document-attach';

export interface LinkedDocument { label: string; href: string }

/** Bank rows of a company, newest first, each with the linked amount and links that open the linked documents. */
export function bankRows(db: Database.Database, companyId: number) {
  const links = db.prepare(`SELECT p.bankTransactionId txn, p.amount, p.saleId, p.purchaseId, TRIM(COALESCE(s.series,b.series,'')||' '||COALESCE(s.number,b.number,'')) label, substr(b.purchaseDate,1,10) purchaseDate
    FROM PaymentAllocation p LEFT JOIN Sale s ON s.id=p.saleId LEFT JOIN Purchase b ON b.id=p.purchaseId WHERE p.companyId=@c
    UNION ALL SELECT b.reimbursedTransactionId, b.sumWithVat, NULL, b.id, TRIM(COALESCE(b.series,'')||' '||COALESCE(b.number,'')), substr(b.purchaseDate,1,10)
    FROM Purchase b WHERE b.companyId=@c AND b.reimbursedTransactionId IS NOT NULL`).all({ c: companyId }) as { txn: number; amount: number; saleId: number | null; purchaseId: number | null; label: string; purchaseDate: string | null }[];
  const originals = new Map(withDocuments(db, companyId, [...new Set(links.flatMap(l => l.purchaseId ?? []))].map(id => ({ id }))).map(p => [p.id, p.documentId]));
  const byRow = new Map<number, { allocated: number; documents: LinkedDocument[] }>();
  for (const l of links) {
    const row = byRow.get(l.txn) ?? byRow.set(l.txn, { allocated: 0, documents: [] }).get(l.txn)!;
    row.allocated += l.amount;
    // our own invoice: its PDF; a purchase: the uploaded original, or its card when there is no file
    const original = l.purchaseId ? originals.get(l.purchaseId) : null;
    const href = l.saleId ? `/api/invoices/${l.saleId}/pdf` : original ? `/api/purchase-documents/${original}/file` : `/purchases?from=${l.purchaseDate}&to=${l.purchaseDate}&open=${l.purchaseId}`;
    if (!row.documents.some(d => d.href === href)) row.documents.push({ label: l.label || '#' + (l.saleId ?? l.purchaseId), href });
  }
  const rows = db.prepare('SELECT * FROM BankTransaction WHERE companyId = ? ORDER BY date DESC, id DESC').all(companyId) as any[];
  return rows.map(t => ({ ...t, allocated: 0, documents: [] as LinkedDocument[], ...byRow.get(t.id) }));
}
