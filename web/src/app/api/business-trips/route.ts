import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { deleteTrip, listTrips, perDiemPreview, saveTrip, tripChoices, tripReport } from '@/lib/business-trips';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// GET ?preview=1&country&dateFrom&dateTo&dailyRate&shortDays – the per diem; ?choices=1 – employees and accounts; ?id – one trip with its advance report; ?year – the trips of the year.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const params = new URL(request.url).searchParams, db = getDb(), companyId = await getActiveCompanyId();
    if (params.get('preview')) return NextResponse.json(perDiemPreview(Object.fromEntries(params)), noStore);
    if (params.get('choices')) return NextResponse.json(tripChoices(db, companyId), noStore);
    if (params.get('id')) return NextResponse.json(tripReport(db, companyId, params.get('id')), noStore);
    const year = Number(params.get('year'));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Neteisingi metai');
    return NextResponse.json(listTrips(db, companyId, year), noStore);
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
  const id = await withCurrentActor(() => saveTrip(db, companyId, body));
  return NextResponse.json(tripReport(db, companyId, id));
}

export async function POST(request: Request) {
  try { return await write(request); } catch (err) { return apiError(err); }
}
export async function PUT(request: Request) {
  try { return await write(request); } catch (err) { return apiError(err); }
}

export async function DELETE(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId(), db = getDb();
    await withCurrentActor(() => deleteTrip(db, companyId, new URL(request.url).searchParams.get('id')));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
