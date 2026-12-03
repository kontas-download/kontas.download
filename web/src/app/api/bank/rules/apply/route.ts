import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { applyRuleChanges, ruleChanges } from '@/lib/bank-rules';
import { NextResponse } from 'next/server';

// Rules for rows already synchronized. Without { commit: true } it only reports what would change.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json().catch(() => ({}));
    const db = getDb();
    if (body?.commit === true) return NextResponse.json({ applied: applyRuleChanges(db, companyId) });
    return NextResponse.json({ changes: ruleChanges(db, companyId) });
  } catch (err) { return apiError(err); }
}
