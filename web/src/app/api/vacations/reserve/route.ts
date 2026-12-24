import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { cancelReserve, postReserve, reserveProposal } from '@/lib/vacations';

export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(reserveProposal(getDb(), await getActiveCompanyId(), new URL(request.url).searchParams.get('date')), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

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
    return NextResponse.json(await withCurrentActor(() => postReserve(db, companyId, body.date)));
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
    const companyId = await getActiveCompanyId();
    const db = getDb();
    return NextResponse.json(await withCurrentActor(() => cancelReserve(db, companyId, new URL(request.url).searchParams.get('date'))));
  } catch (err) {
    return apiError(err);
  }
}
