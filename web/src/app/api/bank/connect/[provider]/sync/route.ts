import { getProvider, syncAccount } from '@/lib/bank-sync';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { NextResponse } from 'next/server';

const validDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

// Manual sync (the user is present, so the PSU headers of this request are forwarded). body: { accountId?, from?, to? } - without accountId all
// enabled accounts; from and to (both) load that period once.
export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    const body = await request.json().catch(() => ({}));
    const period = body?.from === undefined && body?.to === undefined ? undefined : { from: body.from, to: body.to };
    if (period && (!validDate(period.from) || !validDate(period.to) || period.from > period.to || period.from > todayVilnius())) throw new HttpError(400, 'Neteisingas laikotarpis');
    const db = getDb();
    const ids = body?.accountId !== undefined
      ? [Number(body.accountId)]
      : (db.prepare('SELECT id FROM BankApiAccount WHERE companyId=? AND provider=? AND enabled=1 ORDER BY id').all(companyId, provider.id) as { id: number }[]).map(r => r.id);
    const ip = request.headers.get('cf-connecting-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip');
    const userAgent = request.headers.get('user-agent');
    // only real values go to the bank; without them the request counts as a background one
    const psuHeaders = ip && userAgent ? { ip, userAgent } : undefined;
    const results = [];
    for (const id of ids) {
      if (!Number.isSafeInteger(id)) throw new HttpError(400, 'Neteisinga sąskaita');
      if (!db.prepare('SELECT 1 FROM BankApiAccount WHERE id=? AND companyId=? AND provider=?').get(id, companyId, provider.id)) throw new HttpError(404, 'Sąskaita nerasta');
      results.push(await syncAccount(db, companyId, id, { psuHeaders, trigger: 'manual', period }));
    }
    return NextResponse.json({ results });
  } catch (err) {
    return apiError(err);
  }
}
