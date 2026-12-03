import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { listBankRules, saveBankRules } from '@/lib/bank-rules';
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const db = getDb();
    return NextResponse.json({ rules: listBankRules(db, await getActiveCompanyId()), accounts: db.prepare('SELECT code,name FROM ChartOfAccount ORDER BY code').all() });
  } catch (err) { return apiError(err); }
}

// body: { rules: [{ direction, party, details, account, active }] } - the whole list in its order
export async function PUT(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    return NextResponse.json({ rules: saveBankRules(getDb(), companyId, body?.rules) });
  } catch (err) { return apiError(err); }
}
