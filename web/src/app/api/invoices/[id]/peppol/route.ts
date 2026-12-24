import { requireApiAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { peppolInvoice } from '@/lib/peppol-invoice';
import { apiError } from '@/lib/errors';
export const runtime = 'nodejs';
// Peppol BIS Billing 3.0 UBL file of a sales invoice, credit or debit note (lib/peppol-invoice.ts). ?ref= is the buyer reference.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireApiAccess(); if (denied) return denied;
    const url = new URL(request.url);
    const { xml, filename } = peppolInvoice(Number((await context.params).id), await getActiveCompanyId(), url.searchParams.get('ref'));
    return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return apiError(error); }
}
