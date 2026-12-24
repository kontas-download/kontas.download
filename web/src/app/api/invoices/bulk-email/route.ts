import { NextResponse } from 'next/server';
import { checkOrigin, requireApiAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { emailRows } from '@/lib/invoice-bulk';
import { mailConfiguration } from '@/lib/invoice-mail';

// POST { companyId, ids }: the letters that would be sent. Nothing is sent here; each invoice then goes through /api/invoices/[id]/email.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json(), companyId = await getActiveCompanyId();
    if (!body?.companyId) throw new HttpError(400, 'Neteisingi duomenys');
    assertFormCompany(body.companyId, companyId);
    let configured = true;
    try { mailConfiguration(companyId); } catch { configured = false; }
    return NextResponse.json({ configured, rows: emailRows(getDb(), companyId, body.ids) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) { return apiError(err); }
}
