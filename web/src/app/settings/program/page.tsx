import { Download, Settings } from '@/components/icons';
import { requirePageAccess } from '@/lib/access';
import { appBaseUrl, getStoredBaseUrl } from '@/lib/api-access';
import { getDb } from '@/lib/db';
import { getT } from '@/lib/i18n/server';
import { pageTitle } from '@/lib/i18n/page-title';
import { BaseUrlCard } from '@/components/BaseUrlCard';
import { UpdatePanel } from '@/components/UpdatePanel';
import pkg from '../../../../package.json';

export async function generateMetadata() { return { title: await pageTitle('settings.programTitle') }; }
export const dynamic = 'force-dynamic';

export default async function ProgramSettingsPage() {
  const user = await requirePageAccess();
  const { t } = await getT();
  const admin = user.role === 'admin';
  const db = getDb();
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><Settings size={24} className="mt-0.5 shrink-0 sm:mt-0 text-emerald-400" aria-hidden />{t('settings.programTitle')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('settings.programSubtitle')}</p>
        <p className="mt-2 text-sm text-slate-300">kontas.download · {t('settings.version')} {pkg.version}</p>
      </header>
      {!admin && <p className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm text-slate-300">{t('settings.programAdmin')}</p>}
      {admin && <UpdatePanel />}
      {admin && <section id="backup" aria-labelledby="data" className="rounded-xl border border-slate-800 bg-slate-900 p-6">
        <h2 id="data" className="text-lg font-semibold text-white">{t('settings.data')}</h2>
        <p className="mt-1 text-sm text-slate-400">{t('settings.backupHint')}</p>
        <a href="/api/admin/backup" className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors"><Download size={16} aria-hidden />{t('settings.backupDownload')}</a>
      </section>}
      <BaseUrlCard initial={getStoredBaseUrl(db)} effective={appBaseUrl(db)} admin={admin} />
    </div>
  );
}
