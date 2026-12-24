import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, currentErrorLang, translateServerError } from '@/lib/errors';
import { testImas } from '@/lib/imas';

// Tries the certificate at i.MAS. No data is sent.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const result = await testImas(getDb(), await getActiveCompanyId());
    return NextResponse.json({ ...result, lastError: result.lastError && translateServerError(result.lastError, await currentErrorLang()) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return apiError(err);
  }
}
