import type Database from 'better-sqlite3';
import { validEmail } from './company-mail';
import { HttpError } from './errors';
import { invoiceDocument, invoiceEmailDraft, invoiceFilename, type InvoiceDocument } from './invoice-document';
import type { ZipSource } from './zip-stream';

export const MAX_BULK = 200;

/** The invoices picked in the list, each once. An invoice of another company is refused by invoiceDocument. */
export function pickedInvoices(companyId: number, input: unknown): InvoiceDocument[] {
  if (!Array.isArray(input) || !input.length) throw new HttpError(400, 'Pasirinkite dokumentus');
  const ids = [...new Set(input.map(Number))];
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new HttpError(400, 'Neteisingi duomenys');
  if (ids.length > MAX_BULK) throw new HttpError(400, `Vienu metu galima pasirinkti iki ${MAX_BULK} sąskaitų`);
  return ids.map(id => invoiceDocument(id, companyId));
}

export interface EmailRow {
  id: number; number: string; to: string; lang: string; subject: string; text: string;
  /** The last letter with this invoice. `sent` false: the mail server did not confirm it, so the buyer may or may not have it. */
  previous: { sent: boolean; at: number; to: string } | null;
}

/** What would be sent for each invoice: the same letter as when sending one, to the first address of the buyer. */
export function emailRows(db: Database.Database, companyId: number, ids: unknown): EmailRow[] {
  const last = db.prepare('SELECT status, recipient, createdAt FROM InvoiceDelivery WHERE companyId=? AND saleId=? ORDER BY createdAt DESC LIMIT 1');
  return pickedInvoices(companyId, ids).map(doc => {
    const draft = invoiceEmailDraft(doc), before = last.get(companyId, doc.id) as { status: string; recipient: string; createdAt: number } | undefined;
    return {
      id: doc.id, number: doc.number, to: draft.to.split(/[;,\s]+/).find(validEmail) ?? '', lang: draft.lang, subject: draft.subject, text: draft.text,
      previous: before ? { sent: before.status === 'sent', at: before.createdAt, to: before.recipient } : null,
    };
  });
}

/** One PDF per invoice, made one after another while the archive is being sent. */
export async function* pdfEntries(docs: InvoiceDocument[], render: (doc: InvoiceDocument) => Promise<Buffer>): AsyncGenerator<ZipSource> {
  const used = new Set<string>();
  for (const doc of docs) {
    let name = invoiceFilename(doc);
    if (used.has(name.toLowerCase())) name = name.replace(/\.pdf$/, `-${doc.id}.pdf`);
    used.add(name.toLowerCase());
    yield { name, modified: new Date(), data: await render(doc) };
  }
}
