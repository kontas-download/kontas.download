import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { deleteCostObject, listCostObjects, saveCostObject } from '@/lib/cost-objects';

export async function GET() {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(listCostObjects(getDb(), await getActiveCompanyId()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// POST { id?, code, name, kind, active, companyId }: creates or updates an object.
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
    await withCurrentActor(() => saveCostObject(db, companyId, body));
    return NextResponse.json(listCostObjects(db, companyId));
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
    await withCurrentActor(() => deleteCostObject(db, companyId, Number(new URL(request.url).searchParams.get('id'))));
    return NextResponse.json(listCostObjects(db, companyId));
  } catch (err) {
    return apiError(err);
  }
}
