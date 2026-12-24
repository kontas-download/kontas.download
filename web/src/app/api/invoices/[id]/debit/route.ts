import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { createDebitNote } from '@/lib/debit-notes';

// Issues a debit note (DS) against a sales invoice: { series, number, saleDate, payUntil?, reason, items } with positive lines.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const id = Number((await context.params).id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Neteisingas ID');
    const companyId = await getActiveCompanyId(), db = getDb();
    const body = await request.json();
    const { saleId, missingTaxCodes } = await withCurrentActor(() => createDebitNote(db, companyId, id, body ?? {}));
    return NextResponse.json({ success: true, sale: db.prepare('SELECT * FROM Sale WHERE id=?').get(saleId), items: db.prepare('SELECT * FROM SaleItem WHERE saleId=? ORDER BY id').all(saleId), missingTaxCodes });
  } catch (err) {
    return apiError(err);
  }
}
