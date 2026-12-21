import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { bankRows } from '@/lib/bank-list';
import { bookRemainder, clearRemainder } from '@/lib/bank-remainder';

type Context = { params: Promise<{ id: string }> };

async function handle(request: Request, context: Context, action: (companyId: number, id: number) => Promise<void> | void) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const id = Number((await context.params).id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Neteisingas ID');
    const companyId = await getActiveCompanyId();
    await action(companyId, id);
    return NextResponse.json({ success: true, transaction: bankRows(getDb(), companyId).find(t => t.id === id) });
  } catch (err) {
    return apiError(err);
  }
}

// Books the remainder of a card line paid in a foreign currency (bank fee + exchange-rate difference).
export async function POST(request: Request, context: Context) {
  return handle(request, context, async (companyId, id) => {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Tikimasi objekto');
    bookRemainder(getDb(), companyId, id, body);
  });
}

export async function DELETE(request: Request, context: Context) {
  return handle(request, context, (companyId, id) => clearRemainder(getDb(), companyId, id));
}
