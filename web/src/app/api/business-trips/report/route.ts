import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { cancelTripReport, postTripReport } from '@/lib/business-trips';

// POST { id, reportDate, expenseAccount, personAccount } posts the advance report; DELETE ?id undoes it.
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
    return NextResponse.json(await withCurrentActor(() => postTripReport(db, companyId, body)));
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId(), db = getDb();
    return NextResponse.json(await withCurrentActor(() => cancelTripReport(db, companyId, new URL(request.url).searchParams.get('id'))));
  } catch (err) {
    return apiError(err);
  }
}
