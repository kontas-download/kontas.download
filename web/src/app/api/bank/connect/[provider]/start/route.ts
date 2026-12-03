import { getProvider, startAuthorization } from '@/lib/bank-sync';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { NextResponse } from 'next/server';

// body: { name, country } -> { url } where the user authorizes at the bank
export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    const { url } = await startAuthorization(getDb(), companyId, provider, { name: body?.name, country: body?.country });
    return NextResponse.json({ url });
  } catch (err) {
    return apiError(err);
  }
}
