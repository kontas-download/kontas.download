import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { pageTitle } from '@/lib/i18n/page-title';
import { ApprovalsClient } from './ApprovalsClient';

export async function generateMetadata() { return { title: await pageTitle('approvals.title') }; }

export const dynamic = 'force-dynamic';

export default async function ApprovalsPage() {
  await requirePageAccess();
  const companyId = await getActiveCompanyId();
  return <ApprovalsClient key={companyId} companyId={companyId} />;
}
