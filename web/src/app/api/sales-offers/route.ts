import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { DEFAULT_SERIES, defaultInvoiceSeries, getOffer, listOffers, nextOfferNumber, saveOffer, deleteOffer, KINDS } from '@/lib/sales-offers';
import type { OfferKind } from '@/lib/invoice-document';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// GET ?id – one document with lines; ?numbers=1 – next numbers per kind and the default invoice series; ?year[&kind] – the list.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const params = new URL(request.url).searchParams, db = getDb(), companyId = await getActiveCompanyId();
    if (params.get('id')) return NextResponse.json(getOffer(db, companyId, params.get('id')), noStore);
    if (params.get('numbers')) {
      const next = Object.fromEntries(KINDS.map((k: OfferKind) => [k, { series: DEFAULT_SERIES[k], number: nextOfferNumber(db, companyId, k, DEFAULT_SERIES[k]) }]));
      return NextResponse.json({ next, invoiceSeries: defaultInvoiceSeries(db, companyId) }, noStore);
    }
    return NextResponse.json(listOffers(db, companyId, { kind: params.get('kind') || undefined, year: params.get('year') }), noStore);
  } catch (err) {
    return apiError(err);
  }
}

async function write(request: Request) {
  const denied = await requireApiAccess();
  if (denied) return denied;
  const forbidden = await checkOrigin(request);
  if (forbidden) return forbidden;
  const companyId = await getActiveCompanyId();
  const body = await request.json();
  assertFormCompany(body.companyId, companyId);
  const db = getDb();
  const id = await withCurrentActor(() => saveOffer(db, companyId, body));
  return NextResponse.json(getOffer(db, companyId, id));
}
export async function POST(request: Request) { try { return await write(request); } catch (err) { return apiError(err); } }
export async function PUT(request: Request) { try { return await write(request); } catch (err) { return apiError(err); } }

export async function DELETE(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId(), db = getDb();
    await withCurrentActor(() => deleteOffer(db, companyId, new URL(request.url).searchParams.get('id')));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
