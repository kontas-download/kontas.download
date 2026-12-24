import { currentUser, requirePageAccess } from '@/lib/access';
import { bureauOverview } from '@/lib/bureau';
import { todayVilnius } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { pageTitle } from '@/lib/i18n/page-title';
import { BureauClient } from './BureauClient';

export async function generateMetadata() { return { title: await pageTitle('bureau.title') }; }

export const dynamic = 'force-dynamic';

export default async function BureauPage() {
  await requirePageAccess();
  const user = await currentUser();
  return <BureauClient rows={bureauOverview(getDb(), user?.id ?? 0, todayVilnius())} />;
}
