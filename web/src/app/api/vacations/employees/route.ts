import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { listVacationEmployees, saveVacationSettings } from '@/lib/vacations';

// GET ?date=: employees with their entitlement, opening balance and unused days on the date.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(listVacationEmployees(getDb(), await getActiveCompanyId(), new URL(request.url).searchParams.get('date') || ''), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// PUT { id, vacationDaysPerYear, vacationBalanceDays, vacationBalanceDate, companyId }
export async function PUT(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    const db = getDb();
    await withCurrentActor(() => saveVacationSettings(db, companyId, Number(body.id), body));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
