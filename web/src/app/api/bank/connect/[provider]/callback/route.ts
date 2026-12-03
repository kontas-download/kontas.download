import { completeAuthorization, getProvider } from '@/lib/bank-sync';
import { requireApiAccess } from '@/lib/access';
import { appBaseUrl } from '@/lib/api-access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { NextResponse } from 'next/server';

// The bank sends the browser back here with code+state (or error+error_description); the result is shown on the Bank page.
export async function GET(request: Request, context: { params: Promise<{ provider: string }> }) {
  const url = new URL(request.url);
  const back = (ok: boolean) => NextResponse.redirect(new URL('/bank?bankConnect=' + (ok ? 'ok' : 'error'), appBaseUrl(getDb()) || url), 303); // behind a proxy request.url is the internal address
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const provider = getProvider((await context.params).provider);
    if (url.searchParams.get('error')) return back(false);
    const companyId = await getActiveCompanyId();
    await completeAuthorization(getDb(), companyId, provider, url.searchParams.get('code') || '', url.searchParams.get('state') || '');
    return back(true);
  } catch (err) {
    if (err instanceof HttpError && err.status !== 404) return back(false);
    return apiError(err);
  }
}
