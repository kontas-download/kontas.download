import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { SodraClient } from './SodraClient';

export async function generateMetadata() { return { title: await pageTitle('nav.sodra') }; }

export const dynamic = 'force-dynamic';

export default async function SodraPage() {
  await requirePageAccess();
  return <SodraClient companyId={await getActiveCompanyId()} today={todayVilnius()} />;
}
