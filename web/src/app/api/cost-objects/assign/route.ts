import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { assignableSources, assignCostObject } from '@/lib/cost-objects';

// GET ?from=&to=&unassigned=1: documents of the period with income or expense entries and their object.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const p = new URL(request.url).searchParams;
    return NextResponse.json(assignableSources(getDb(), await getActiveCompanyId(), p.get('from'), p.get('to'), p.get('unassigned') === '1'), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// POST { items: [{ sourceType, sourceId }], costObjectId | null, companyId }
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
    return NextResponse.json({ changed: await withCurrentActor(() => assignCostObject(db, companyId, body)) });
  } catch (err) {
    return apiError(err);
  }
}
