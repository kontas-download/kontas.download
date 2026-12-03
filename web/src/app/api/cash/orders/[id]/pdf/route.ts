import { requireApiAccess } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompany } from '@/lib/company';
import { cashOrder, orderLabel } from '@/lib/cash-book';
import { renderCashOrder } from '@/lib/cash-pdf';

export const runtime = 'nodejs';
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const company = await getActiveCompany();
    const order = cashOrder(getDb(), company.id, Number((await context.params).id));
    const pdf = await renderCashOrder(company, order);
    return new Response(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${orderLabel(order)}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (err) {
    return apiError(err);
  }
}
