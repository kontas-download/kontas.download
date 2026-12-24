'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from '@/components/icons';
import { useT } from '@/lib/i18n/client';
import { STEPS_COOKIE, hideSteps } from '@/lib/first-steps';
import type { FirstStep } from '@/lib/settings-status';

/** What is left to set up in the active company; disappears when everything is done or when the user puts it away. */
export function FirstSteps({ steps, companyId }: { steps: FirstStep[]; companyId: number }) {
  const t = useT();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const hide = () => {
    const now = document.cookie.split('; ').find(c => c.startsWith(`${STEPS_COOKIE}=`))?.slice(STEPS_COOKIE.length + 1);
    document.cookie = `${STEPS_COOKIE}=${hideSteps(now, companyId)}; path=/; max-age=31536000; samesite=lax`;
    setHidden(true);
  };
  return (
    <section aria-labelledby="first-steps" className="rounded-xl border border-emerald-800 bg-emerald-950/20 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="first-steps" className="text-base font-semibold text-white">{t('dashboard.stepsTitle')}</h2>
          <p className="text-sm text-slate-400">{t('dashboard.stepsIntro', { count: steps.filter(s => !s.done).length })}</p>
        </div>
        <button type="button" onClick={hide} className="text-sm text-slate-400 underline underline-offset-4 hover:text-slate-200">{t('dashboard.stepsHide')}</button>
      </div>
      <ol className="mt-3 divide-y divide-slate-800">
        {steps.map(s => (
          <li key={s.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0 flex-1 basis-60">
              <div className={`text-sm font-medium ${s.done ? 'text-slate-400' : 'text-slate-100'}`}>{t(`dashboard.step_${s.key}`)}</div>
              {!s.done && <p className="text-xs text-slate-400">{t(`dashboard.step_${s.key}Hint`, s.key === 'requisites' ? { missing: s.missing.map(m => t(`dashboard.miss_${m}`)).join(', ') } : undefined)}</p>}
            </div>
            {s.done
              ? <span className="inline-flex items-center gap-1.5 text-sm text-emerald-400"><CheckCircle2 size={16} aria-hidden />{t('dashboard.stepDone')}</span>
              : <Link href={s.href} aria-label={`${t('dashboard.stepOpen')}: ${t(`dashboard.step_${s.key}`)}`} className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 hover:bg-slate-800 transition-colors">{t('dashboard.stepOpen')}</Link>}
          </li>
        ))}
      </ol>
    </section>
  );
}
