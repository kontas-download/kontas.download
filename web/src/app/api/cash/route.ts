import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { cashBook, checkedPeriod, issueCashOrder } from '@/lib/cash-book';

// ?from=&to= (both required): the cash book of the period.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const q = new URL(request.url).searchParams, { from, to } = checkedPeriod(q.get('from'), q.get('to'));
    return NextResponse.json(cashBook(getDb(), await getActiveCompanyId(), from, to), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// body: { source } - issues the cash order of this movement (or returns the issued one).
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json().catch(() => ({}));
    return NextResponse.json({ order: issueCashOrder(getDb(), companyId, body?.source) });
  } catch (err) {
    return apiError(err);
  }
}
