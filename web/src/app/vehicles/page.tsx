import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { VehiclesClient } from './VehiclesClient';

export async function generateMetadata() { return { title: await pageTitle('nav.vehicles') }; }

export const dynamic = 'force-dynamic';

export default async function VehiclesPage() {
  await requirePageAccess();
  return <VehiclesClient companyId={await getActiveCompanyId()} today={todayVilnius()} />;
}
