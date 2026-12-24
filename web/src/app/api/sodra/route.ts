import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { samDraft, saveEmployeeSodra, saveSodraSettings, sodraEmployees, sodraSettings } from '@/lib/sodra';

// GET ?month=YYYY-MM: the settings, the SAM draft of the month and the 1-SD / 2-SD drafts of the employees. Nothing is sent to Sodra.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const month = /^(\d{4})-(\d{2})$/.exec(new URL(request.url).searchParams.get('month') || '');
    if (!month) throw new HttpError(400, 'Neteisingi metai arba mėnuo');
    const db = getDb(), companyId = await getActiveCompanyId();
    return NextResponse.json({ settings: sodraSettings(db, companyId), sam: samDraft(db, companyId, Number(month[1]), Number(month[2])), employees: sodraEmployees(db, companyId) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}

// POST { action: 'saveSettings' | 'saveEmployee', companyId, ... }
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    const save = body.action === 'saveSettings' ? saveSodraSettings : body.action === 'saveEmployee' ? saveEmployeeSodra : null;
    if (!save) throw new HttpError(400, 'Neteisingi duomenys');
    await withCurrentActor(() => save(getDb(), companyId, body));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
