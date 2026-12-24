import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { CostObjectsClient } from './CostObjectsClient';

export async function generateMetadata() { return { title: await pageTitle('nav.costObjects') }; }

export const dynamic = 'force-dynamic';

export default async function CostObjectsPage() {
  await requirePageAccess();
  const today = todayVilnius();
  return <CostObjectsClient companyId={await getActiveCompanyId()} defaultFrom={`${today.slice(0, 4)}-01-01`} defaultTo={today} />;
}
