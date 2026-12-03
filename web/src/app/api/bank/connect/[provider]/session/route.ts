import { deleteSession, getProvider } from '@/lib/bank-sync';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { NextResponse } from 'next/server';

// body: { id } - revokes the session at the bank and removes it with its accounts; imported transactions stay.
export async function DELETE(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    const id = Number(body?.id);
    if (!Number.isSafeInteger(id)) throw new HttpError(400, 'Neteisingas ID');
    await deleteSession(getDb(), companyId, provider, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
