'use client';
import { useT } from '@/lib/i18n/client';
import { MailSignatureSection } from './MailSignatureSection';
import { SmtpForm } from './SmtpForm';

/** Mail of a company that is not the active one. The active company has its own page (Settings -> Mail), where the mailbox for received invoices is too. */
export function CompanySmtpDialog({ company, onClose }: { company: { id: number; name: string; email?: string | null }; onClose: () => void }) {
  const t = useT();
  return <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('settings.mailTitle')}>
    <div className="bg-slate-900 border border-slate-800 text-slate-100 rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6 space-y-4">
      <h2 className="font-bold text-lg text-white">{t('settings.mailTitle')} — {company.name}</h2>
      <SmtpForm company={company} />
      <MailSignatureSection companyId={company.id} />
      <p className="text-xs text-slate-400">{t('docs.settingsActiveOnly')}</p>
      <div className="flex justify-end"><button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 transition-colors">{t('common.close')}</button></div>
    </div>
  </div>;
}
