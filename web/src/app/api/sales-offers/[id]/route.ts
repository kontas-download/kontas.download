import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { convertOffer, getOffer, invoiceFromOffer, setOfferStatus } from '@/lib/sales-offers';

// POST { action: 'status', status } | { action: 'convert', target, date, dueDate? } | { action: 'invoice', series, number, saleDate, payUntil }
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    const db = getDb(), id = (await context.params).id;
    if (body.action === 'status') return NextResponse.json(await withCurrentActor(() => setOfferStatus(db, companyId, id, body.status)));
    if (body.action === 'convert') { const newId = await withCurrentActor(() => convertOffer(db, companyId, id, body.target, body.date, body.dueDate)); return NextResponse.json(getOffer(db, companyId, newId)); }
    if (body.action === 'invoice') { const result = await withCurrentActor(() => invoiceFromOffer(db, companyId, id, body)); return NextResponse.json({ ...result, offer: getOffer(db, companyId, id) }); }
    throw new HttpError(400, 'Neteisingi duomenys');
  } catch (err) {
    return apiError(err);
  }
}
