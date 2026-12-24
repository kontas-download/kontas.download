import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany, currentErrorLang, translateServerError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { clearOpening, entriesBefore, openingState, OpeningLineError, saveOpening } from '@/lib/opening-balances';

// GET [?date=]: the saved opening balances; with a date also how many other entries lie before it.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const db = getDb(), companyId = await getActiveCompanyId();
    const date = new URL(request.url).searchParams.get('date');
    const state = openingState(db, companyId);
    return NextResponse.json({ ...state, entriesBefore: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? entriesBefore(db, companyId, date) : null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// PUT { date, lines: [{ account, debit, credit, clientId?, clientName? }], companyId }: replaces the whole set.
export async function PUT(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    return NextResponse.json(await withCurrentActor(() => saveOpening(getDb(), companyId, body)));
  } catch (err) {
    if (err instanceof OpeningLineError) return NextResponse.json({ error: translateServerError(err.message, await currentErrorLang()), line: err.line }, { status: 400 });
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
    return NextResponse.json(await withCurrentActor(() => clearOpening(getDb(), companyId)));
  } catch (err) {
    return apiError(err);
  }
}
