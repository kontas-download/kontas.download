import { requirePageAccess } from '@/lib/access';
import { todayVilnius } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { cashBook } from '@/lib/cash-book';
import { pageTitle } from '@/lib/i18n/page-title';
import { CashClient } from './CashClient';

export async function generateMetadata() { return { title: await pageTitle('nav.cash') }; }
export const dynamic = 'force-dynamic';

export default async function CashPage() {
  await requirePageAccess();
  const today = todayVilnius();
  return <CashClient initial={cashBook(getDb(), await getActiveCompanyId(), today.slice(0, 4) + '-01-01', today)} />;
}
