import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, HttpError } from '@/lib/errors';
import { imasSettings, removeImas, requestCertificate, saveCertificate, setImasEnvironment } from '@/lib/imas/access';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return NextResponse.json(imasSettings(getDb(), await getActiveCompanyId()), noStore);
  } catch (err) {
    return apiError(err);
  }
}

// body: { action: 'request' } makes the key and the signing request; { certificate: base64 } stores the certificate; { environment } switches sending.
export async function PUT(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Tikimasi objekto');
    const db = getDb(), companyId = await getActiveCompanyId();
    if (body.action === 'request') return NextResponse.json(requestCertificate(db, companyId), noStore);
    if (body.certificate !== undefined) return NextResponse.json(saveCertificate(db, companyId, body.certificate), noStore);
    if (body.environment !== undefined) return NextResponse.json(setImasEnvironment(db, companyId, body.environment), noStore);
    throw new HttpError(400, 'Nežinomas veiksmas');
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    return NextResponse.json(removeImas(getDb(), await getActiveCompanyId()), noStore);
  } catch (err) {
    return apiError(err);
  }
}
