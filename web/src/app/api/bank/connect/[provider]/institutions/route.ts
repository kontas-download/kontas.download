import { getProvider, listInstitutions } from '@/lib/bank-sync';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { NextResponse } from 'next/server';

export async function GET(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    return NextResponse.json({ institutions: await listInstitutions(getDb(), companyId, provider, {}, /^[A-Za-z]{2}$/.test(new URL(request.url).searchParams.get('country') || '') ? new URL(request.url).searchParams.get('country')!.toUpperCase() : 'LT') });
  } catch (err) {
    return apiError(err);
  }
}
