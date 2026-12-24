import { getDb } from './db';
import { HttpError } from './errors';
import { XML_MIME, detectMime, getDocument, publicRow, storeDocument } from './purchase-recognition';

// Proof that the person really paid a purchase from own funds: a statement or a screenshot of the personal account or card. It is stored
// write-once like every original and attached to the purchase right away as an attachment marked paymentProof; no recognition, no queue,
// no change to the ledger.
export function addPaymentProof(companyId: number, purchaseId: number, file: { buffer: Buffer; fileName: string; mimeType?: string }, userId: number | null) {
  const db = getDb();
  if (!Number.isSafeInteger(purchaseId) || purchaseId <= 0) throw new HttpError(400, 'Neteisingas ID');
  const purchase = db.prepare('SELECT id, paidBy, docType FROM Purchase WHERE id=? AND companyId=?').get(purchaseId, companyId) as { id: number; paidBy: string | null; docType: string | null } | undefined;
  if (!purchase) throw new HttpError(404, 'Pirkimas nerastas');
  if ((purchase.docType ?? 'SF') !== 'SF') throw new HttpError(409, 'Prie kreditinio dokumento kitų dokumentų prisegti negalima');
  if (purchase.paidBy !== 'PERSON') throw new HttpError(409, 'Mokėjimo įrodymą galima pridėti tik prie pirkimo, kurį asmuo apmokėjo savo lėšomis');
  // A statement is a PDF or a picture; an XML e-invoice is a purchase document, not a proof of payment.
  if (detectMime(file.buffer) === XML_MIME) throw new HttpError(415, 'Mokėjimo įrodymas turi būti PDF arba nuotrauka (JPEG, PNG, WebP, HEIC).');
  const stored = storeDocument(companyId, { buffer: file.buffer, fileName: file.fileName, mimeType: file.mimeType, source: 'UPLOAD' });
  db.prepare(`UPDATE PurchaseDocument SET status='CONFIRMED', purchaseId=?, role='ATTACHMENT', paymentProof=1, confirmedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now'), confirmedBy=?, error=NULL WHERE id=? AND companyId=?`)
    .run(purchaseId, userId, stored.id, companyId);
  return publicRow(getDocument(companyId, stored.id));
}

