import { requirePageAccess } from '@/lib/access';
import { annualYears } from '@/lib/annual-statements';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { AnnualStatementsClient } from './AnnualStatementsClient';

export async function generateMetadata() { return { title: await pageTitle('nav.annual') }; }
export const dynamic = 'force-dynamic';

export default async function AnnualStatementsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  await requirePageAccess();
  const companyId = await getActiveCompanyId(), today = todayVilnius(), years = annualYears(getDb(), companyId, today);
  const asked = Number((await searchParams).year), last = Number(today.slice(0, 4)) - 1;
  return <AnnualStatementsClient companyId={companyId} years={years} initialYear={years.includes(asked) ? asked : last} today={today} />;
}
