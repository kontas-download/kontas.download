import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { personFunds, postToPersonAccount } from '@/lib/person-fund';

// Purchases paid from own funds that the company has not repaid yet, with the amount owed per person and the account it accumulates on.
export async function GET() {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(personFunds(getDb(), await getActiveCompanyId()));
  } catch (err) {
    return apiError(err);
  }
}

// body: { person, account, ids } - posts these purchases to the person's account.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    const posted = await withCurrentActor(() => postToPersonAccount(getDb(), companyId, body ?? {}));
    return NextResponse.json({ posted, ...personFunds(getDb(), companyId) });
  } catch (err) {
    return apiError(err);
  }
}
