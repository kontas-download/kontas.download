import { cookies } from 'next/headers';
import { Settings } from '@/components/icons';
import { requirePageAccess } from '@/lib/access';
import { getT } from '@/lib/i18n/server';
import { THEME_COOKIE, parseTheme } from '@/lib/theme';
import { SettingsClient } from './SettingsClient';
import { pageTitle } from '@/lib/i18n/page-title';

export async function generateMetadata() { return { title: await pageTitle('nav.settings') }; }

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const user = await requirePageAccess();
  const { t } = await getT();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><Settings size={24} className="text-emerald-400" aria-hidden />{t('settings.mineTitle')}</h1>
        <p className="mt-1 text-slate-400">{t('settings.subtitle')}</p>
      </header>
      <SettingsClient theme={theme} name={user.name || user.email} email={user.email} role={user.role} />
    </div>
  );
}
