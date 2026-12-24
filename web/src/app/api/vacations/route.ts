import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { addVacation, deleteVacation, listVacations, vacationProposal } from '@/lib/vacations';

// GET ?year=2026 : the leave register; GET ?employeeId=&dateFrom=&dateTo= : the proposal (working days, average, pay).
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const p = new URL(request.url).searchParams, db = getDb(), companyId = await getActiveCompanyId();
    if (p.get('employeeId')) return NextResponse.json(vacationProposal(db, companyId, { employeeId: p.get('employeeId'), dateFrom: p.get('dateFrom'), dateTo: p.get('dateTo') }), { headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(listVacations(db, companyId, Number(p.get('year')) || new Date().getFullYear()), { headers: { 'Cache-Control': 'no-store' } });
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
    return NextResponse.json({ id: await withCurrentActor(() => addVacation(db, companyId, body)) });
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
    await withCurrentActor(() => deleteVacation(db, companyId, Number(new URL(request.url).searchParams.get('id'))));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
