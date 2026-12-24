// Pure helpers of the opening balances (shared by the page and the server).
export interface OpeningLine { account: string; debit: number; credit: number; clientId?: number | null; clientName?: string | null }

export const money = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? Math.round(n * 100) / 100 : null;
};

// Text pasted from a spreadsheet or a trial balance: "account;debit;credit[;counterparty]" per line (tab, semicolon or comma separated;
// a comma is a decimal separator when the line also has tabs or semicolons). A header line and empty lines are skipped.
export function parseOpeningText(text: string): { lines: OpeningLine[]; errors: string[] } {
  const lines: OpeningLine[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const row = raw.trim();
    if (!row) return;
    const sep = row.includes('\t') ? '\t' : row.includes(';') ? ';' : ',';
    const cells = row.split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
    if (!/^\d{1,8}$/.test(cells[0] || '')) { if (i > 0 || /\d/.test(cells[0] || '') ) errors.push(`${i + 1}: ${row.slice(0, 60)}`); return; }
    const debit = money(cells[1]), credit = money(cells[2]);
    if (debit === null || credit === null) { errors.push(`${i + 1}: ${row.slice(0, 60)}`); return; }
    lines.push({ account: cells[0], debit, credit, clientName: cells[3] || null });
  });
  return { lines, errors };
}

