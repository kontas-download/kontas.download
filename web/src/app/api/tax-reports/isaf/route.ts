import { requireApiAccess } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { validTaxDate } from '@/lib/tax';
import { companyIsaf } from '@/lib/isaf-file';
import { NextResponse } from 'next/server';

const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const url = new URL(request.url);
    const start = url.searchParams.get('start') || '';
    const end = url.searchParams.get('end') || '';
    if (!validTaxDate(start) || !validTaxDate(end)) return NextResponse.json({ error: 'Nurodykite laikotarpį start ir end (YYYY-MM-DD)', code: 'ISAF_BAD_PERIOD' }, { status: 400, headers });
    const result = companyIsaf(getDb(), await getActiveCompanyId(), start, end);
    if (!result.applicable) return NextResponse.json({ error: 'i.SAF nesudarytas', code: 'ISAF_NOT_APPLICABLE', issues: result.issues }, { status: 409, headers });
    if (!result.xml) return NextResponse.json({ error: 'i.SAF nesudarytas: reikalingas rankinis dokumentų patikrinimas', code: 'ISAF_NEEDS_REVIEW', issues: result.issues }, { status: 409, headers });
    return new NextResponse(result.xml, { headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="iSAF_${start}_${end}.xml"` } });
  } catch (err) {
    return apiError(err);
  }
}
