import Link from 'next/link';
import { BookOpenCheck } from '@/components/icons';
import { requirePageAccess } from '@/lib/access';
import { companyTaxMode } from '@/lib/tax';
import { todayVilnius } from '@/lib/dates';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { formatDate } from '@/lib/i18n/translate';
import { getT } from '@/lib/i18n/server';
import { pageTitle } from '@/lib/i18n/page-title';
import { accountingOverview } from '@/lib/settings-status';

export async function generateMetadata() { return { title: await pageTitle('settings.accTitle') }; }
export const dynamic = 'force-dynamic';

// The settings themselves stay on the pages they belong to; this list shows the current value of each and where to change it.
export default async function AccountingSettingsPage() {
  await requirePageAccess();
  const { t, lang } = await getT();
  const companyId = await getActiveCompanyId();
  const o = accountingOverview(getDb(), companyId, companyTaxMode(companyId, todayVilnius()));
  const rules = (count: number) => t('settings.acc_rulesValue', { count });
  const rows: { key: string; value: string; href: string }[] = [
    { key: 'vat', value: t(`settings.acc_vat_${o.taxMode}`), href: `/companies?edit=${companyId}` },
    { key: 'obligations', value: t('settings.acc_obligationsValue', { count: o.obligations }), href: '/tax-calendar#obligations' },
    { key: 'lock', value: o.lockedThrough ? t('settings.acc_lockValue', { date: formatDate(lang, o.lockedThrough) }) : t('settings.acc_lockNone'), href: `/companies?control=${companyId}` },
    { key: 'accounts', value: '', href: '/accounts' },
    { key: 'cost', value: t(`settings.acc_cost_${o.costMethod}`), href: '/stock#costing' },
    { key: 'depreciation', value: t(`settings.acc_depreciation_${o.depreciation}`), href: '/assets' },
    { key: 'approvals', value: o.approvalSteps ? t('settings.acc_approvalsValue', { count: o.approvalSteps }) : t('settings.acc_approvalsNone'), href: '/approvals#approval-route' },
    { key: 'supplierRules', value: rules(o.supplierRules), href: '/purchase-documents/rules' },
    { key: 'bankRules', value: rules(o.bankRules), href: '/bank#rules' },
    { key: 'taxRules', value: '', href: '/rules' },
  ];
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><BookOpenCheck size={24} className="mt-0.5 shrink-0 sm:mt-0 text-emerald-400" aria-hidden />{t('settings.accTitle')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('settings.accSubtitle')}</p>
      </header>
      <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900">
        {rows.map(r => (
          <li key={r.key} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">{t(`settings.acc_${r.key}`)}</h2>
              <p className="text-sm text-slate-400">{t(`settings.acc_${r.key}Hint`)}</p>
            </div>
            <div className="flex shrink-0 items-center justify-between gap-4 sm:justify-end">
              {r.value && <span className="text-sm font-medium text-slate-200">{r.value}</span>}
              <Link href={r.href} aria-label={`${t('settings.change')}: ${t(`settings.acc_${r.key}`)}`} className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 hover:bg-slate-800 transition-colors">{t('settings.change')}</Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
