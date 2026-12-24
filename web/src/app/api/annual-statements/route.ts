import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { annualDraft, approveAnnual, checkedYear, reopenAnnual, saveAnnual } from '@/lib/annual-statements';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// GET ?year=: the statements of the year with their checks.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(annualDraft(getDb(), await getActiveCompanyId(), new URL(request.url).searchParams.get('year')), noStore);
  } catch (err) {
    return apiError(err);
  }
}

// POST { action: save | approve | reopen, companyId, year, ... }: answers with the statements after the change.
const ACTIONS: Record<string, (db: ReturnType<typeof getDb>, companyId: number, body: Record<string, unknown>) => void> = {
  save: saveAnnual, approve: (db, c, b) => approveAnnual(db, c, b), reopen: reopenAnnual,
};
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    if (typeof body.action !== 'string' || !Object.hasOwn(ACTIONS, body.action)) throw new HttpError(400, 'Neteisingi duomenys');
    await withCurrentActor(() => ACTIONS[body.action](getDb(), companyId, body));
    return NextResponse.json(annualDraft(getDb(), companyId, checkedYear(body.year)), noStore);
  } catch (err) {
    return apiError(err);
  }
}
