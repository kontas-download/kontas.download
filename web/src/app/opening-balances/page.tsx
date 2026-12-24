import { requirePageAccess } from '@/lib/access';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { todayVilnius } from '@/lib/dates';
import { pageTitle } from '@/lib/i18n/page-title';
import { OpeningClient } from './OpeningClient';

export async function generateMetadata() { return { title: await pageTitle('nav.opening') }; }

export const dynamic = 'force-dynamic';

export default async function OpeningBalancesPage() {
  await requirePageAccess();
  const companyId = await getActiveCompanyId();
  const db = getDb();
  const accounts = db.prepare('SELECT code, name FROM ChartOfAccount ORDER BY code').all() as { code: string; name: string }[];
  const clients = (db.prepare('SELECT DISTINCT name FROM Client WHERE companyId=? AND name IS NOT NULL ORDER BY name LIMIT 5000').all(companyId) as { name: string }[]).map(c => c.name);
  return <OpeningClient companyId={companyId} accounts={accounts} clients={clients} defaultDate={`${todayVilnius().slice(0, 4)}-01-01`} />;
}
