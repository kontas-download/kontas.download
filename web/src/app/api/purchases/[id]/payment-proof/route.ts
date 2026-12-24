import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, currentUser, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { addPaymentProof } from '@/lib/payment-proof';

// multipart/form-data: file (PDF or picture, up to 20 MB), optional companyId of the open form. Attaches a statement of the personal account or
// card to a purchase paid from own funds; no recognition, no queue.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const id = Number((await context.params).id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Neteisingas ID');
    const form = await request.formData();
    assertFormCompany(form.get('companyId'), companyId);
    const file = form.get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Pridėkite failą');
    if (file.size > 20 * 1024 * 1024) throw new HttpError(413, 'Failas per didelis: leidžiama iki 20 MB');
    const buffer = Buffer.from(await file.arrayBuffer());
    const user = await currentUser();
    const document = await withCurrentActor(() => addPaymentProof(companyId, id, { buffer, fileName: file.name, mimeType: file.type }, user?.id ?? null));
    return NextResponse.json({ success: true, document }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
