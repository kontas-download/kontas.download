'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BulkDialog, bulkRequest, type BulkItem } from './Bulk';
import { useT } from '@/lib/i18n/client';
import type { CostObject } from '@/lib/cost-objects';

/** Puts the picked sales or purchases on one cost object, or takes them off it. */
export function BulkCostObject({ companyId, type, items, onClose }: { companyId: number; type: 'SALE' | 'PURCHASE'; items: BulkItem[]; onClose: () => void }) {
  const t = useT();
  const [objects, setObjects] = useState<CostObject[] | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetch('/api/cost-objects', { cache: 'no-store' }).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); if (!cancelled) setObjects(d.filter((o: CostObject) => o.active)); })
      .catch(e => { if (!cancelled) setError(e.message || t('common.error')); });
    return () => { cancelled = true; };
  }, [t]);
  return <BulkDialog title={t('bulk.cost')} items={items} confirm={t('bulk.costDo')} disabled={!value} onClose={onClose}
    run={item => bulkRequest('/api/cost-objects/assign', { companyId, costObjectId: value === 'NONE' ? null : Number(value), items: [{ sourceType: type, sourceId: item.id }] })}>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {objects && !objects.length ? <p>{t('bulk.costNone')} <Link href="/cost-objects" className="text-emerald-400 underline">{t('nav.costObjects')}</Link></p>
      : <label className="block text-xs text-slate-400">{t('bulk.costPick')}
        <select value={value} disabled={!objects} onChange={e => setValue(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none">
          <option value="">—</option>
          {objects?.map(o => <option key={o.id} value={o.id}>{o.code} · {o.name}</option>)}
          <option value="NONE">{t('bulk.costClear')}</option>
        </select>
      </label>}
    <p className="text-slate-400">{t('bulk.costHint')}</p>
  </BulkDialog>;
}
