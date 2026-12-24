import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { TripsClient } from './TripsClient';

export async function generateMetadata() { return { title: await pageTitle('nav.trips') }; }

export const dynamic = 'force-dynamic';

export default async function BusinessTripsPage() {
  await requirePageAccess();
  return <TripsClient companyId={await getActiveCompanyId()} today={todayVilnius()} />;
}
