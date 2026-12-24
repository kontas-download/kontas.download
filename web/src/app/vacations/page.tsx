import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { VacationsClient } from './VacationsClient';

export async function generateMetadata() { return { title: await pageTitle('nav.vacations') }; }

export const dynamic = 'force-dynamic';

export default async function VacationsPage() {
  await requirePageAccess();
  return <VacationsClient companyId={await getActiveCompanyId()} today={todayVilnius()} />;
}
