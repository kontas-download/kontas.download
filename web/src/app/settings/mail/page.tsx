import { Mail } from '@/components/icons';
import { requirePageAccess } from '@/lib/access';
import { getActiveCompany } from '@/lib/company';
import { getDb } from '@/lib/db';
import { getT } from '@/lib/i18n/server';
import { pageTitle } from '@/lib/i18n/page-title';
import { listConnections } from '@/lib/settings-status';
import { ConnectionState } from '@/components/ConnectionState';
import { DocumentInboxSection } from '@/components/DocumentInboxSection';
import { MailSignatureSection } from '@/components/MailSignatureSection';
import { SmtpForm } from '@/components/SmtpForm';

export async function generateMetadata() { return { title: await pageTitle('settings.mailTitle') }; }
export const dynamic = 'force-dynamic';

const card = 'rounded-xl border border-slate-800 bg-slate-900 p-5 sm:p-6 space-y-4';

export default async function MailSettingsPage() {
  await requirePageAccess();
  const { t } = await getT();
  const company = await getActiveCompany();
  const connections = listConnections(getDb(), company.id);
  const state = (key: string) => { const c = connections.find(x => x.key === key)!; return <ConnectionState state={c.state} label={t(`settings.state_${c.state}`)} />; };
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center"><Mail size={24} className="mt-0.5 shrink-0 sm:mt-0 text-emerald-400" aria-hidden />{t('settings.mailTitle')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('settings.mailSubtitle')}</p>
      </header>
      <section id="smtp" aria-labelledby="smtp-title" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="smtp-title" className="text-lg font-semibold text-white">{t('companies.smtpTitle')}</h2>{state('mail')}</div>
        <SmtpForm key={company.id} company={{ id: company.id, email: company.email }} />
      </section>
      <section id="signature" className={card}><MailSignatureSection key={company.id} companyId={company.id} plain /></section>
      <section id="inbox" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold text-white">{t('settings.mailInTitle')}</h2>{state('inbox')}</div>
        <DocumentInboxSection key={company.id} />
      </section>
    </div>
  );
}
