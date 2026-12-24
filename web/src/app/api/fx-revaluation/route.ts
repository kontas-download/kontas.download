import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { applyRevaluation, cancelRevaluation, revaluationPreview } from '@/lib/fx-revaluation';

// GET ?date=2026-12-31: open foreign-currency supplier debts with the ECB rate of the date and the difference to post.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(await revaluationPreview(getDb(), await getActiveCompanyId(), new URL(request.url).searchParams.get('date')), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// POST { date, companyId }: posts the revaluation and its reversal on the next day.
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
    const preview = await revaluationPreview(db, companyId, body.date);
    await withCurrentActor(() => applyRevaluation(db, companyId, preview));
    return NextResponse.json(await revaluationPreview(db, companyId, preview.date));
  } catch (err) {
    return apiError(err);
  }
}

// DELETE ?date=2026-12-31: removes the revaluation of the date and its reversal.
export async function DELETE(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const date = new URL(request.url).searchParams.get('date');
    await withCurrentActor(() => cancelRevaluation(getDb(), companyId, date));
    return NextResponse.json(await revaluationPreview(getDb(), companyId, date));
  } catch (err) {
    return apiError(err);
  }
}
