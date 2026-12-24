import Link from 'next/link';
import { Settings } from '@/components/icons';
import { requirePageAccess } from '@/lib/access';
import { getT } from '@/lib/i18n/server';
import { pageTitle } from '@/lib/i18n/page-title';
import { ConnectionState } from '@/components/ConnectionState';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { translateServerError } from '@/lib/errors';
import { listConnections } from '@/lib/settings-status';
import { ApiSettingsClient } from './ApiSettingsClient';

export async function generateMetadata() { return { title: await pageTitle('api.title') }; }

export const dynamic = 'force-dynamic';

export default async function ApiSettingsPage() {
  await requirePageAccess();
  const { t, lang } = await getT();
  const connections = listConnections(getDb(), await getActiveCompanyId());
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><Settings size={24} className="text-emerald-400" aria-hidden />{t('api.title')}</h1>
        <p className="mt-1 text-slate-400">{t('api.subtitle')}</p>
      </header>
      <section aria-labelledby="connected" className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 id="connected" className="text-lg font-semibold text-white">{t('settings.conn_title')}</h2>
        <ul className="mt-3 divide-y divide-slate-800">
          {connections.map(c => (
            <li key={c.key} className="py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={c.href} className="text-sm font-medium text-slate-100 underline decoration-slate-600 underline-offset-4 hover:text-white">{t(`settings.conn_${c.key}`)}</Link>
                <ConnectionState state={c.state} label={t(`settings.state_${c.state}`)} />
              </div>
              {c.state === 'ERROR' && <p className="mt-1 text-xs text-rose-300">{c.error ? translateServerError(c.error, lang) : t('settings.conn_expired')}</p>}
            </li>
          ))}
        </ul>
      </section>
      <ApiSettingsClient />
    </div>
  );
}
