import { requireApiAccess } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompany } from '@/lib/company';
import { cashBook, checkedPeriod } from '@/lib/cash-book';
import { renderCashBook } from '@/lib/cash-pdf';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const company = await getActiveCompany();
    const q = new URL(request.url).searchParams, { from, to } = checkedPeriod(q.get('from'), q.get('to'));
    const pdf = await renderCashBook(company, cashBook(getDb(), company.id, from, to));
    return new Response(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="kasos-knyga-${from}-${to}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (err) {
    return apiError(err);
  }
}
