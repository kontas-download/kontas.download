import { createHash } from 'node:crypto';
import { parseDate } from './bank-import';
import type { ParsedRow } from './bank-import';
import type { CamtResult, CamtStatement } from './bank-camt';

// CSV statement of the Baltic Swedbank internet bank. Every line has 12 quoted fields and there may be no header:
// account, line type, date, "name | codes | bank | IBAN", details, amount, currency, D/K, bank reference, type, payment code, document number.
// Line types: 10 opening balance, 20 transaction, 82 turnover, 86 closing balance.
const LINE = /^"[A-Z]{2}\d{2}[A-Z0-9]{8,30}","(10|20|82|86)","/;
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const lines = (input: string) => input.replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
const cents = (raw: string) => /^\d+\.\d{2}$/.test(raw) ? Math.round(Number(raw) * 100) : null;

export function looksLikeSwedbankCsv(input: string) {
  return lines(input.slice(0, 5000)).slice(0, 2).some(l => LINE.test(l));
}

export function parseSwedbankCsv(input: string, companyId: number): CamtResult {
  const errors: string[] = [], warnings: string[] = [], rows: ParsedRow[] = [];
  const accounts = new Map<string, { opening: number | null; closing: number | null; sum: number; count: number; from: string | null; to: string | null }>();
  const seen = new Map<string, number>();
  lines(input).forEach((line, i) => {
    const label = `Eilutė ${i + 1}`;
    if (!LINE.test(line)) { if (i > 0) errors.push(`${label}: neatpažinta išrašo eilutė`); return; } // the first line may be a header
    // The bank does not always escape quotes inside a field, so the line is split at the borders of the fields.
    const f = line.replace(/^"|"$/g, '').split('","').map(v => v.replace(/""/g, '"').trim());
    const [iban, type, rawDate, party, rawDetails, rawAmount, currency, side, reference, , code] = f;
    const date = parseDate(rawDate), amount = cents(rawAmount);
    if (f.length < 9 || !date || amount === null || (side !== 'D' && side !== 'K')) { errors.push(`${label}: neteisinga data, suma arba kryptis`); return; }
    if (currency !== 'EUR') { errors.push(`${label}: valiuta ${currency}, priimamas tik EUR`); return; }
    const signed = side === 'D' ? -amount : amount;
    let account = accounts.get(iban);
    if (!account) accounts.set(iban, account = { opening: null, closing: null, sum: 0, count: 0, from: null, to: null });
    if (type === '10') { account.opening ??= signed; account.from ??= date; return; }
    if (type === '86') { account.closing = signed; account.to = date; return; }
    if (type === '82' || amount === 0) return;
    const parts = party.split('|').map(v => v.trim()), last = parts[parts.length - 1];
    // Only the name is kept: the other parts are company, personal and bank codes.
    const details = [rawDetails.replace(/(\s*\/)+\s*$/, '').trim(), code].filter(Boolean).join(' ').slice(0, 1000);
    // The fee of a payment has the same reference as the payment, so the amount belongs to the key too.
    const base = [companyId, iban, 'swedbank', reference || `${date}|${parts[0]}|${details}`, signed].join('|');
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    rows.push({ date, sum: signed / 100, clientName: parts[0].slice(0, 256), details, reference: (reference || '').slice(0, 100), line: i + 1, hash: createHash('sha256').update(base + '|' + n).digest('hex'), account: iban, counterIban: parts.length > 1 && IBAN.test(last) ? last : undefined });
    account.sum += signed; account.count++;
  });
  const statements: CamtStatement[] = [...accounts].map(([iban, a]) => {
    const reconciled = a.opening === null || a.closing === null ? null : a.opening + a.sum === a.closing;
    if (reconciled === false) errors.push(`${iban}: pradžios likutis ${(a.opening! / 100).toFixed(2)} + operacijos ${(a.sum / 100).toFixed(2)} nelygu pabaigos likučiui ${(a.closing! / 100).toFixed(2)}: faile trūksta dalies operacijų arba jis pakeistas`);
    if (reconciled === null) warnings.push(`${iban}: faile nėra pradžios/pabaigos likučių, išrašo išsamumo patikrinti negalima`);
    return { iban, fromDate: a.from, toDate: a.to, opening: a.opening === null ? null : a.opening / 100, closing: a.closing === null ? null : a.closing / 100, entries: a.count, skipped: 0, reconciled };
  });
  return { rows, errors, columns: {}, ambiguousDirection: false, statements, warnings };
}
