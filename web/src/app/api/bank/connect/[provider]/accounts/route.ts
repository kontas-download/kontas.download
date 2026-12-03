import { getProvider } from '@/lib/bank-sync';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { NextResponse } from 'next/server';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(_request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    const db = getDb();
    const sessions = db.prepare('SELECT id,aspspName,aspspCountry,validUntil,status,createdAt FROM BankApiSession WHERE companyId=? AND provider=? ORDER BY id DESC').all(companyId, provider.id);
    const accounts = db.prepare('SELECT id,sessionRowId,iban,currency,name,enabled,autoSync,ledgerAccount,syncFrom,lastSyncedAt,lastBookingDate,lastError FROM BankApiAccount WHERE companyId=? AND provider=? ORDER BY id').all(companyId, provider.id);
    return NextResponse.json({ sessions, accounts });
  } catch (err) {
    return apiError(err);
  }
}

// body: { id, enabled?, autoSync?, syncFrom? }
export async function PATCH(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    const id = Number(body?.id);
    const db = getDb();
    if (!Number.isSafeInteger(id) || !db.prepare('SELECT id FROM BankApiAccount WHERE id=? AND companyId=? AND provider=?').get(id, companyId, provider.id)) throw new HttpError(404, 'Sąskaita nerasta');
    if (body.syncFrom !== undefined && (typeof body.syncFrom !== 'string' || !DATE.test(body.syncFrom) || Number.isNaN(Date.parse(body.syncFrom)))) throw new HttpError(400, 'Neteisinga pradžios data');
    if (body.autoSync !== undefined && typeof body.autoSync !== 'boolean') throw new HttpError(400, 'Neteisinga reikšmė');
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') throw new HttpError(400, 'Neteisinga reikšmė');
    if (body.ledgerAccount !== undefined && (typeof body.ledgerAccount !== 'string' || !/^27/.test(body.ledgerAccount) || !db.prepare('SELECT 1 FROM ChartOfAccount WHERE code=?').get(body.ledgerAccount))) throw new HttpError(400, 'Pasirinkite banko sąskaitą iš sąskaitų plano (27...)');
    if (body.ledgerAccount !== undefined) db.prepare('UPDATE BankApiAccount SET ledgerAccount=? WHERE id=? AND companyId=?').run(body.ledgerAccount, id, companyId);
    if (body.enabled !== undefined) db.prepare('UPDATE BankApiAccount SET enabled=? WHERE id=? AND companyId=?').run(body.enabled ? 1 : 0, id, companyId);
    if (body.autoSync !== undefined) db.prepare('UPDATE BankApiAccount SET autoSync=? WHERE id=? AND companyId=?').run(body.autoSync ? 1 : 0, id, companyId);
    // a new start date must take effect, so the progress marker is cleared (stored rows are recognised as duplicates)
    if (body.syncFrom !== undefined) db.prepare('UPDATE BankApiAccount SET syncFrom=?, lastBookingDate=NULL WHERE id=? AND companyId=?').run(body.syncFrom, id, companyId);
    return NextResponse.json(db.prepare('SELECT id,sessionRowId,iban,currency,name,enabled,autoSync,ledgerAccount,syncFrom,lastSyncedAt,lastBookingDate,lastError FROM BankApiAccount WHERE id=?').get(id));
  } catch (err) {
    return apiError(err);
  }
}
