import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, currentUser } from '@/lib/access';
import { accessReady } from '@/lib/api-access';
import { apiError, assertFormCompany, currentErrorLang, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { checkFiling, filingEntry, listAttempts, localizeFiling, providerForForm, submitFiling, type FilingEntry } from '@/lib/filing';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

async function attempts(companyId: number, entry: FilingEntry) {
  const lang = await currentErrorLang();
  return listAttempts(getDb(), companyId, entry).map(a => ({ id: a.id, at: a.at, action: a.action, result: a.result, message: localizeFiling(a.message, lang), ref: a.ref }));
}

// ?code=&periodEnd=[&employeeId=]: the system of the form, whether sending is set up and the attempt history. Read-only.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const entry = filingEntry(params.get('code'), params.get('periodEnd'), params.get('employeeId'));
    const companyId = await getActiveCompanyId();
    const provider = providerForForm(entry.code);
    return NextResponse.json({
      provider: provider && { id: provider.id, label: provider.label, manualUrl: provider.manualUrl, ready: accessReady(getDb(), companyId, provider.id) },
      attempts: await attempts(companyId, entry),
    }, noStore);
  } catch (err) {
    return apiError(err);
  }
}

// body: { companyId, code, periodEnd, employeeId?, action: 'submit' | 'check', again? }. The file is made on the server; the page never sends its content.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json();
    const entry = filingEntry(body?.code, body?.periodEnd, body?.employeeId);
    if (body.action !== 'submit' && body.action !== 'check') throw new HttpError(400, 'Nežinomas veiksmas');
    const companyId = await getActiveCompanyId();
    if (!body.companyId) throw new HttpError(400, 'Neteisingi duomenys');
    assertFormCompany(body.companyId, companyId);
    const db = getDb(), actorId = (await currentUser())?.id ?? null;
    const result = body.action === 'submit' ? await submitFiling(db, companyId, actorId, entry, body.again === true) : await checkFiling(db, companyId, actorId, entry);
    const message = localizeFiling(result.message + (result.detail ? ' Atsakymas: ' + result.detail : ''), await currentErrorLang());
    return NextResponse.json({ result: { result: result.result, message, link: result.link ?? null }, attempts: await attempts(companyId, entry) }, noStore);
  } catch (err) {
    return apiError(err);
  }
}
