import { requireApiAccess } from '@/lib/access';
import { annualDraft } from '@/lib/annual-statements';
import { renderAnnualStatements } from '@/lib/annual-statement-pdf';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError } from '@/lib/errors';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const draft = annualDraft(getDb(), await getActiveCompanyId(), new URL(request.url).searchParams.get('year'));
    const pdf = await renderAnnualStatements(draft);
    return new Response(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="metines-ataskaitos-${draft.year}${draft.approvedOn ? '' : '-projektas'}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (err) {
    return apiError(err);
  }
}
