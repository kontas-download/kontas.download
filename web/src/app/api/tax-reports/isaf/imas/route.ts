import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, currentUser } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, assertFormCompany, currentErrorLang, HttpError, translateServerError } from '@/lib/errors';
import { checkIsaf, isafFiling, isafPeriod, submitIsaf, uploadIsaf, type IsafFiling, type Transfer } from '@/lib/imas';

async function reply(filing: IsafFiling) {
  const lang = await currentErrorLang();
  const show = (t: Transfer) => ({ id: t.id, at: t.at, action: t.action, result: t.result, message: t.message && translateServerError(t.message, lang), registers: t.registers ?? [], errors: t.errors ?? [] });
  const { environment, hasCertificate, validTo, expired } = filing.settings;
  return NextResponse.json({ settings: { environment, hasCertificate, validTo, expired }, stage: filing.stage, current: filing.current && show(filing.current), transfers: filing.transfers.map(show) }, { headers: { 'Cache-Control': 'no-store' } });
}

// ?start=&end=: what is known about the i.SAF of the period. Read-only, nothing is asked from i.MAS.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const { start, end } = isafPeriod(params.get('start'), params.get('end'));
    return await reply(isafFiling(getDb(), await getActiveCompanyId(), start, end));
  } catch (err) {
    return apiError(err);
  }
}

// body: { companyId, start, end, action: 'upload' | 'check' | 'submit', again? }. The file is made on the server; the page never sends its content.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json();
    const { start, end } = isafPeriod(body?.start, body?.end);
    if (!body.companyId) throw new HttpError(400, 'Neteisingi duomenys');
    const companyId = await getActiveCompanyId();
    assertFormCompany(body.companyId, companyId);
    const db = getDb(), actorId = (await currentUser())?.id ?? null;
    if (body.action === 'upload') return await reply(await uploadIsaf(db, companyId, actorId, start, end, body.again === true));
    if (body.action === 'check') return await reply(await checkIsaf(db, companyId, actorId, start, end));
    if (body.action === 'submit') return await reply(await submitIsaf(db, companyId, actorId, start, end));
    throw new HttpError(400, 'Nežinomas veiksmas');
  } catch (err) {
    return apiError(err);
  }
}
