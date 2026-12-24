'use client';

import { useState } from 'react';
import { Download } from '@/components/icons';
import { todayVilnius } from '@/lib/dates';
import { useT } from '@/lib/i18n/client';
import { buildXlsx, type XlsxSheet } from '@/lib/xlsx';

export async function downloadXlsx(filename: string, sheets: XlsxSheet[]) {
  const file = await buildXlsx(sheets);
  const url = URL.createObjectURL(new Blob([file], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}_${todayVilnius()}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Saves the rows of the page as an Excel file. `sheets` is called on click, so nothing is prepared in advance. */
export function ExcelButton({ file, sheets, disabled = false, className = '' }: { file: string; sheets: () => XlsxSheet[]; disabled?: boolean; className?: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    setBusy(true); setFailed(false);
    try { await downloadXlsx(file, sheets()); } catch (err) { console.error('Excel export failed:', err); setFailed(true); } finally { setBusy(false); }
  }
  return <button type="button" disabled={disabled || busy} onClick={() => void save()} title={t(failed ? 'table.excelFailed' : 'table.exportExcel')}
    className={`no-print inline-flex items-center gap-1.5 self-start rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50 hover:bg-slate-800 transition-colors ${failed ? 'border-rose-700 text-rose-300' : 'border-slate-700 text-slate-200'} ${className}`}>
    <Download className="h-3.5 w-3.5 text-emerald-400" aria-hidden /><span>{failed ? t('table.excelFailed') : 'Excel'}</span>
  </button>;
}
