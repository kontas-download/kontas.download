import { requirePageAccess } from '@/lib/access';
import { todayVilnius } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getActiveCompany, getActiveCompanyId } from '@/lib/company';
import { itemCatalog } from '@/lib/item-catalog';
import { rules } from '@/lib/rules';
import { pageTitle } from '@/lib/i18n/page-title';
import { OffersClient } from './OffersClient';

export async function generateMetadata() { return { title: await pageTitle('nav.offers') }; }

export const dynamic = 'force-dynamic';

export default async function OffersPage() {
  await requirePageAccess();
  const companyId = await getActiveCompanyId();
  const db = getDb();
  const today = todayVilnius();
  const clients = db.prepare('SELECT id, name FROM Client WHERE companyId = ? ORDER BY name ASC').all(companyId) as { id: number; name: string }[];
  const chargesVat = (await getActiveCompany()).effectiveTaxMode === 'STANDARD_VAT';
  return <OffersClient companyId={companyId} today={today} clients={clients} chargesVat={chargesVat} defaultVat={chargesVat ? rules.number('vat.rate.standard', today) : 0} catalog={itemCatalog(db, companyId)} />;
}
