import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { YearCloseClient } from './YearCloseClient';

export async function generateMetadata() { return { title: await pageTitle('nav.yearClose') }; }

export const dynamic = 'force-dynamic';

export default async function YearClosePage() {
  await requirePageAccess();
  // Default: the last finished year.
  return <YearCloseClient companyId={await getActiveCompanyId()} defaultYear={Number(todayVilnius().slice(0, 4)) - 1} />;
}
