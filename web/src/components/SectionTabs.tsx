'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useT } from '@/lib/i18n/client';
import { PAYROLL_TABS, SETTINGS_SECTIONS, payrollTabOf, settingsSectionOf } from '@/lib/menu';

const tab = (on: boolean) => `shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${on ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`;

/** Tabs above the pages that belong together: all settings sections (with whom they affect) and the two payroll pages. */
export function SectionTabs() {
  const t = useT();
  const pathname = usePathname();
  const section = settingsSectionOf(pathname);
  const payroll = payrollTabOf(pathname);
  const [me, setMe] = useState<{ role: string; company: string } | null>(null);
  const settings = Boolean(section);
  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    fetch('/api/auth/me').then(r => r.ok ? r.json() : null).then(d => { if (d && !cancelled) setMe({ role: d.role, company: d.company || '' }); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [settings]);

  // On a phone the row scrolls sideways: bring the open tab into view.
  useEffect(() => {
    const on = document.querySelector<HTMLElement>('#section-tabs [aria-current="page"]'), row = on?.parentElement;
    if (on && row) row.scrollLeft = on.offsetLeft - row.offsetLeft - 16;
  }, [pathname, me]);

  if (section) {
    const visible = SETTINGS_SECTIONS.filter(s => !s.adminOnly || me?.role === 'admin' || s.key === section.key);
    const scope = section.key === 'company' ? t('settings.scope_companies') : section.scope === 'company' ? (me?.company ? t('settings.scope_company', { company: me.company }) : '…') : t(`settings.scope_${section.scope}`);
    return (
      <nav id="section-tabs" aria-label={t('settings.sections')} className="no-print border-b border-slate-800 px-4 pt-4 sm:px-6 lg:px-8">
        <div className="flex gap-1 overflow-x-auto pb-2">
          {visible.map(s => <Link key={s.key} href={s.href} prefetch={false} aria-current={s.key === section.key ? 'page' : undefined} className={tab(s.key === section.key)}>{t(`settings.sec_${s.key}`)}</Link>)}
        </div>
        <p className="pb-3 text-xs text-slate-400">{scope}</p>
      </nav>
    );
  }
  if (payroll) {
    return (
      <nav id="section-tabs" aria-label={t('nav.payroll')} className="no-print border-b border-slate-800 px-4 pt-4 sm:px-6 lg:px-8">
        <div className="flex gap-1 overflow-x-auto pb-2">
          {PAYROLL_TABS.map(p => <Link key={p.key} href={p.href} prefetch={false} aria-current={p.key === payroll.key ? 'page' : undefined} className={tab(p.key === payroll.key)}>{t(`nav.${p.key}`)}</Link>)}
        </div>
        <p className="pb-3 text-xs text-slate-400">{t(`nav.${payroll.key}Hint`)}</p>
      </nav>
    );
  }
  return null;
}
