import { checkOrigin, requireApiAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { pdfEntries, pickedInvoices } from '@/lib/invoice-bulk';
import { renderInvoicePdf } from '@/lib/invoice-pdf';
import { zipStream } from '@/lib/zip-stream';

export const runtime = 'nodejs';

// POST { companyId, ids }: the PDF files of the picked invoices in one ZIP archive.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json(), companyId = await getActiveCompanyId();
    if (!body?.companyId) throw new HttpError(400, 'Neteisingi duomenys');
    assertFormCompany(body.companyId, companyId);
    const docs = pickedInvoices(companyId, body.ids);
    return new Response(zipStream(pdfEntries(docs, renderInvoicePdf)), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="saskaitos_${todayVilnius()}.zip"`, 'Cache-Control': 'no-store' } });
  } catch (err) { return apiError(err); }
}
