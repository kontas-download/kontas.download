import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { offerDocument } from '@/lib/sales-offers';
import { offerMailDraft } from '@/lib/doc-language';
import { renderInvoicePdf } from '@/lib/invoice-pdf';
import { validEmail, mailConfiguration, sendInvoiceEmail } from '@/lib/invoice-mail';
import { apiError, HttpError } from '@/lib/errors';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// GET: the letter draft in the document language; POST { to, subject, text, lang, requestId } sends it with the PDF (once per requestId).
export async function GET(request: Request, context: Context) {
  try {
    const denied = await requireApiAccess(); if (denied) return denied;
    const doc = offerDocument(getDb(), await getActiveCompanyId(), (await context.params).id, new URL(request.url).searchParams.get('lang'));
    let configured = true; try { mailConfiguration(doc.companyId); } catch { configured = false; }
    return NextResponse.json({ to: doc.mailTo || doc.buyer.email || '', lang: doc.lang, configured, ...offerMailDraft(doc.lang, { kind: doc.offer!.kind, number: doc.number, total: doc.total, currency: doc.currency, dueDate: doc.dueDate, seller: doc.seller.name }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const denied = await requireApiAccess(); if (denied) return denied;
    const forbidden = await checkOrigin(request); if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId(), db = getDb();
    const body = await request.json();
    const doc = offerDocument(db, companyId, (await context.params).id, body?.lang);
    if (!body || !validEmail(body.to) || typeof body.subject !== 'string' || !body.subject.trim() || body.subject.length > 200 || /[\r\n]/.test(body.subject) || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 10000 || typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId)) throw new HttpError(400, 'Patikrinkite adresą, temą ir laiško tekstą');
    const previous = db.prepare('SELECT offerId, status, messageId FROM SalesOfferDelivery WHERE companyId=? AND requestId=?').get(companyId, body.requestId) as { offerId: number; status: string; messageId: string } | undefined;
    if (previous) {
      if (previous.offerId !== doc.id) throw new HttpError(409, 'Siuntimo identifikatorius jau naudojamas');
      if (previous.status === 'sent') return NextResponse.json({ success: true, messageId: previous.messageId, duplicate: true });
      throw new HttpError(409, 'Šis siuntimas jau buvo vykdytas. Prieš siųsdami pakartotinai patikrinkite rezultatą.');
    }
    mailConfiguration(companyId);
    const pdf = await renderInvoicePdf(doc);
    db.prepare("INSERT INTO SalesOfferDelivery(companyId, offerId, requestId, recipient, status, createdAt) VALUES(?,?,?,?,'sending',?)").run(companyId, doc.id, body.requestId, body.to, Date.now());
    try {
      const messageId = await sendInvoiceEmail(doc, pdf, body.to, body.subject.trim(), body.text);
      db.prepare("UPDATE SalesOfferDelivery SET status='sent', messageId=? WHERE companyId=? AND requestId=?").run(messageId, companyId, body.requestId);
      db.prepare("UPDATE SalesOffer SET status='SENT', updatedAt=datetime('now') WHERE id=? AND companyId=? AND status='DRAFT'").run(doc.id, companyId);
      return NextResponse.json({ success: true, messageId });
    } catch {
      db.prepare("UPDATE SalesOfferDelivery SET status='uncertain' WHERE companyId=? AND requestId=?").run(companyId, body.requestId);
      throw new HttpError(502, 'Nepavyko patvirtinti siuntimo. Prieš kartodami patikrinkite paštą, kad išvengtumėte dublikato.');
    }
  } catch (error) { return apiError(error); }
}
