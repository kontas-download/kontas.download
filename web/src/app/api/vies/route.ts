import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { checkVies, viesHistory } from '@/lib/vies';

// GET ?vatCode=LV...: stored checks of the code, the newest first.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json({ checks: viesHistory(getDb(), await getActiveCompanyId(), new URL(request.url).searchParams.get('vatCode')) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// POST { vatCode, companyId? }: asks VIES now and stores the answer.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    if (body.companyId !== undefined) assertFormCompany(body.companyId, companyId);
    return NextResponse.json({ check: await checkVies(getDb(), companyId, body.vatCode) });
  } catch (err) {
    return apiError(err);
  }
}
