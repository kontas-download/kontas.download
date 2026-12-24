import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { linkTripDocument } from '@/lib/business-trips';

// Links or unlinks a purchase / bank payment: { tripId, sourceType: PURCHASE|BANK, sourceId, linked }.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    const db = getDb();
    return NextResponse.json(await withCurrentActor(() => linkTripDocument(db, companyId, body)));
  } catch (err) {
    return apiError(err);
  }
}
