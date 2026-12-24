import { NextResponse } from 'next/server';
import { requireApiAccess } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { costReport } from '@/lib/cost-objects';

// GET ?from=&to=: income, expenses and result per cost object for the period.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const p = new URL(request.url).searchParams;
    return NextResponse.json(costReport(getDb(), await getActiveCompanyId(), p.get('from'), p.get('to')), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}
