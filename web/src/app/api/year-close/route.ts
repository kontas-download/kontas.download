import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { closeYear, reopenYear, yearCloseStatus } from '@/lib/year-close';

const tariff = (v: unknown) => (v === '2' || v === '3' ? v : '1');

// GET ?year=2026&tariffCode=1: the state of the year-end closing and the suggested corporate income tax.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const url = new URL(request.url);
    return NextResponse.json(yearCloseStatus(getDb(), await getActiveCompanyId(), url.searchParams.get('year'), { tariffCode: tariff(url.searchParams.get('tariffCode')) }), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// POST { year, citAmount, transfer, companyId }: posts the tax and the closing entries.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    return NextResponse.json(await withCurrentActor(() => closeYear(getDb(), companyId, body.year, { citAmount: body.citAmount, transfer: body.transfer })));
  } catch (err) {
    return apiError(err);
  }
}

// DELETE ?year=2026: removes the closing of the year (while the period is not locked).
export async function DELETE(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    return NextResponse.json(await withCurrentActor(() => reopenYear(getDb(), companyId, new URL(request.url).searchParams.get('year'))));
  } catch (err) {
    return apiError(err);
  }
}
