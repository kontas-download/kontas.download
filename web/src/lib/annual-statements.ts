import type Database from 'better-sqlite3';
import { BALANCE, FORM_SETS, INCOME, detailLines, figures, type Figures, type FormSet, type Precision, type Turnover } from './annual-statement-forms';
import { companyKind } from './company-kind';
import { todayVilnius } from './dates';
import { HttpError } from './errors';
import { rules } from './rules/registry';
import { validTaxDate } from './tax';
import { isClosingEntry, isResultTransfer } from './year-close-sql';
import annualMessages from './i18n/messages/annual';

// Annual financial statements of a calendar financial year from the general ledger, in the official form of the company's choice.
// The statements are a draft until approved; approving keeps the figures, and the next year takes its comparative column from them.

// The text parts. `for`: the form set that has the field; the rest belong to both.
export const FIELDS: { key: string; for?: FormSet; kind?: 'number' | 'date' | 'long'; required?: boolean }[] = [
  { key: 'legalStatus' }, { key: 'preparedOn', kind: 'date' }, { key: 'documentNo' },
  { key: 'managerTitle', required: true }, { key: 'managerName', required: true }, { key: 'accountantTitle' }, { key: 'accountantName' },
  { key: 'employees', kind: 'number', required: true }, { key: 'employeesPrevious', kind: 'number' },
  { key: 'registeredOn', for: 'MB38', kind: 'date', required: true }, { key: 'branches', for: 'MB38' }, { key: 'activity', for: 'MB38', kind: 'long', required: true },
  { key: 'policyChange', for: 'MB38', kind: 'long' }, { key: 'contributions', for: 'MB38', kind: 'long' }, { key: 'advanceProfit', for: 'MB38', kind: 'long' },
  { key: 'guarantees', for: 'MB38', kind: 'long' }, { key: 'other', for: 'MB38', kind: 'long' },
  { key: 'commitments', for: 'MICRO', kind: 'long' }, { key: 'groupCommitments', for: 'MICRO', kind: 'long' }, { key: 'managerLoans', for: 'MICRO', kind: 'long' },
  { key: 'laterEvents', for: 'MICRO', kind: 'long' }, { key: 'ownShares', for: 'MICRO', kind: 'long' },
];
export const fieldsOf = (formSet: FormSet) => FIELDS.filter(f => !f.for || f.for === formSet);
// Taken over from the statements of the previous year when a new year is opened.
const CARRIED = ['managerTitle', 'managerName', 'accountantTitle', 'accountantName', 'registeredOn', 'branches', 'activity'];

export type Details = Record<string, string>;
export interface Check { level: 'error' | 'warning'; code: string; params?: Record<string, string> }
interface Snapshot { values: Record<string, number>; previous: Record<string, number> }
interface Row { formSet: FormSet; precision: Precision; details: string; moves: string; approvedOn: string | null; approvalDocument: string | null; snapshot: string | null }
export interface AnnualDraft {
  year: number; formSet: FormSet; precision: Precision; details: Details; moves: Record<string, string>;
  company: { name: string; code: string | null; address: string | null };
  values: Record<string, number>; previous: Record<string, number>; previousFrom: 'APPROVED' | 'LEDGER' | 'NONE';
  accounts: (Figures['accounts'][number] & { name: string })[];
  approvedOn: string | null; approvalDocument: string | null; due: string | null; checks: Check[];
  hints: { contributionsDue: number; advanceProfit: number };
}

export function checkedYear(value: unknown): number {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Neteisingi metai');
  return year;
}
const rowOf = (db: Database.Database, companyId: number, year: number) =>
  db.prepare('SELECT formSet,precision,details,moves,approvedOn,approvalDocument,snapshot FROM AnnualStatement WHERE companyId=? AND year=?').get(companyId, year) as Row | undefined;

function turnovers(db: Database.Database, companyId: number, year: number) {
  const balance: Turnover = new Map(), income: Turnover = new Map();
  const add = (map: Turnover, account: string, cents: number) => map.set(account, (map.get(account) || 0) + cents);
  let entries = 0;
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const rows = db.prepare('SELECT substr(date,1,10) day, debitAccount d, creditAccount c, amount, sourceType FROM GeneralEntry WHERE companyId=? AND substr(date,1,10)<=?').all(companyId, to) as { day: string; d: string; c: string; amount: number; sourceType: string | null }[];
  for (const e of rows) {
    const cents = Math.round(e.amount * 100);
    add(balance, e.d, cents); add(balance, e.c, -cents);
    if (e.day < from) continue;
    entries++;
    if (isClosingEntry(e.sourceType) || isResultTransfer(e.d, e.c)) continue;
    if (/^[56]/.test(e.d)) add(income, e.d, cents);
    if (/^[56]/.test(e.c)) add(income, e.c, -cents);
  }
  return { balance, income, entries, any: rows.length > 0 };
}

/** Last day for filing the statements of the year; null when it runs from the approval and they are not approved yet. */
export function filingDue(kind: ReturnType<typeof companyKind>, year: number, approvedOn: string | null): string | null {
  const end = `${year}-12-31`;
  if (kind === 'MB') return `${year + 1}-${rules.at('calendar.fs.mb.due', end)}`;
  if (kind === 'COMPANY') return `${year + 1}-${rules.at('calendar.fs.company.due', end)}`;
  if (!approvedOn) return null;
  return new Date(Date.parse(approvedOn + 'T00:00:00Z') + rules.number('calendar.fs.other.days', end) * 86_400_000).toISOString().slice(0, 10);
}

const parse = <T,>(text: string | null | undefined, empty: T): T => { try { return text ? JSON.parse(text) as T : empty; } catch { return empty; } };
const CONTRA = /\((-|\+\/-)\)/;

export function annualDraft(db: Database.Database, companyId: number, yearInput: unknown, today: string = todayVilnius()): AnnualDraft {
  const year = checkedYear(yearInput);
  const company = db.prepare('SELECT name, code, address FROM Company WHERE id=?').get(companyId) as AnnualDraft['company'];
  const kind = companyKind(company.name);
  const saved = rowOf(db, companyId, year), last = rowOf(db, companyId, year - 1);
  const formSet = saved?.formSet ?? last?.formSet ?? (kind === 'MB' ? 'MB38' : 'MICRO'), precision = saved?.precision ?? last?.precision ?? 'EUR';
  const lastDetails = parse<Details>(last?.details, {});
  const details = saved ? parse<Details>(saved.details, {}) : { ...Object.fromEntries(CARRIED.filter(k => lastDetails[k]).map(k => [k, lastDetails[k]])), ...(lastDetails.employees ? { employeesPrevious: lastDetails.employees } : {}) };
  const moves = parse<Record<string, string>>((saved ?? last)?.moves, {});
  const names = new Map((db.prepare('SELECT code, name FROM ChartOfAccount').all() as { code: string; name: string }[]).map(a => [a.code, a.name]));

  const now = turnovers(db, companyId, year), before = turnovers(db, companyId, year - 1);
  const current = figures(formSet, precision, now.balance, now.income, moves);
  const past = figures(formSet, precision, before.balance, before.income, moves);
  const lastSnapshot = last?.formSet === formSet && last.precision === precision ? parse<Snapshot | null>(last.snapshot, null) : null;
  const kept = parse<Snapshot | null>(saved?.snapshot, null);
  const previous = lastSnapshot?.values ?? past.values;

  const checks: Check[] = [];
  const say = (level: Check['level'], code: string, params?: Check['params']) => checks.push({ level, code, ...(params ? { params } : {}) });
  const eur = (v: number) => v.toFixed(2);
  const list = (items: { account: string; cents: number }[]) => items.map(a => `${a.account} (${eur(a.cents / 100)})`).join(', ');
  if (year >= Number(today.slice(0, 4))) say('error', 'yearNotOver');
  if (!now.entries) say('error', 'noEntries');
  const homeless = current.accounts.filter(a => !a.line);
  if (homeless.length) say('error', 'unclassified', { accounts: list(homeless) });
  else if (Math.abs(current.difference) >= 0.005) say('error', 'unbalanced', { amount: eur(current.difference) });
  for (const f of fieldsOf(formSet)) if (f.required && !details[f.key]) say('error', 'missing', { field: f.key });
  if (kind === 'MB' ? formSet !== 'MB38' : kind === 'COMPANY' && formSet === 'MB38') say(kind === 'MB' ? 'warning' : 'error', kind === 'MB' ? 'mbOtherForm' : 'companyWrongForm');
  if (formSet === 'MICRO') {
    const end = `${year}-12-31`, limit = (id: string) => rules.number(id, end);
    const over = [current.values.TA > limit('statements.micro.assets'), current.values.P1 > limit('statements.micro.revenue'), Number(details.employees || 0) > limit('statements.micro.employees')].filter(Boolean).length;
    if (over >= 2) say('warning', 'notMicro');
  }
  // Tax and closing of the year.
  const taxLine = formSet === 'MB38' ? 'P9' : 'P14', beforeTax = formSet === 'MB38' ? 'P8' : 'P13';
  if (current.values[beforeTax] > 0 && !current.values[taxLine]) say('warning', 'taxNotPosted');
  const lock = (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough;
  if (!lock || lock < `${year}-12-31`) say('warning', 'notLocked');
  // An asset with a credit balance or a debt with a debit balance: the ledger is wrong or the amount belongs to another line.
  const odd = current.accounts.filter(a => a.part === 'balance' && !a.moved && a.line && !CONTRA.test(names.get(a.account) || '') && (/^[12]/.test(a.account) ? a.cents < 0 : /^4/.test(a.account) && a.cents > 0));
  if (odd.length) say('warning', 'oddSide', { accounts: list(odd) });
  const reserves = formSet === 'MB38' ? current.accounts.filter(a => a.part === 'balance' && !a.moved && /^3[123]/.test(a.account)) : [];
  if (reserves.length) say('warning', 'mbReserves', { accounts: list(reserves) });
  if (!before.any) say('warning', 'noPrevious');
  else if (lastSnapshot && Object.keys(lastSnapshot.values).some(k => lastSnapshot.values[k] !== past.values[k])) say('warning', 'previousChanged', { year: String(year - 1) });
  else if (!lastSnapshot) say('warning', 'previousNotApproved', { year: String(year - 1) });
  if (kept && Object.keys(kept.values).some(k => kept.values[k] !== current.values[k])) say('warning', 'changedAfterApproval');

  const debit = (accounts: string[]) => {
    const marks = accounts.map(() => '?').join(',');
    return (db.prepare(`SELECT COALESCE(ROUND(SUM(amount),2),0) s FROM GeneralEntry WHERE companyId=? AND substr(date,1,4)=? AND debitAccount IN (${marks})`).get(companyId, String(year), ...accounts) as { s: number }).s;
  };
  return {
    year, formSet, precision, details, moves, company,
    values: kept?.values ?? current.values, previous: kept?.previous ?? previous,
    previousFrom: lastSnapshot ? 'APPROVED' : before.any ? 'LEDGER' : 'NONE',
    accounts: current.accounts.map(a => ({ ...a, name: names.get(a.account) || '' })),
    approvedOn: saved?.approvedOn ?? null, approvalDocument: saved?.approvalDocument ?? null,
    due: filingDue(kind, year, saved?.approvedOn ?? null), checks,
    hints: { contributionsDue: (now.balance.get('309') || 0) / 100, advanceProfit: debit(['24471', '24472']) },
  };
}

/** Lithuanian text of a check, for the tax calendar (the page translates the codes itself). */
export function checkText(check: Check): string {
  const lt = annualMessages.lt as Record<string, string>;
  const params = check.code === 'missing' ? { field: lt[`field_${check.params?.field}`] } : check.params;
  return (lt[`check_${check.code}`] ?? check.code).replace(/\{(\w+)\}/g, (all, key) => params?.[key] ?? all);
}

export function annualYears(db: Database.Database, companyId: number, today: string = todayVilnius()): number[] {
  const found = (db.prepare("SELECT DISTINCT CAST(substr(date,1,4) AS INTEGER) y FROM GeneralEntry WHERE companyId=? UNION SELECT year FROM AnnualStatement WHERE companyId=?").all(companyId, companyId) as { y: number }[]).map(r => r.y);
  return [...new Set([...found, Number(today.slice(0, 4)) - 1])].filter(y => y >= 2000 && y <= Number(today.slice(0, 4))).sort((a, b) => b - a);
}

function assertOpen(db: Database.Database, companyId: number, year: number) {
  if (rowOf(db, companyId, year)?.approvedOn) throw new HttpError(409, 'Ataskaitų rinkinys patvirtintas: pirmiausia atšaukite patvirtinimą');
}

export function saveAnnual(db: Database.Database, companyId: number, body: Record<string, unknown>) {
  const year = checkedYear(body.year);
  const formSet = body.formSet as FormSet, precision = body.precision as Precision;
  if (!FORM_SETS.includes(formSet) || (precision !== 'EUR' && precision !== 'CENT')) throw new HttpError(400, 'Neteisingi duomenys');
  const source = (body.details && typeof body.details === 'object' ? body.details : {}) as Record<string, unknown>;
  const details: Details = {};
  for (const f of FIELDS) {
    const value = typeof source[f.key] === 'string' ? (source[f.key] as string).trim().slice(0, f.kind === 'long' ? 3000 : 200) : '';
    if (!value) continue;
    if (f.kind === 'number' && !/^\d{1,5}([.,]\d{1,2})?$/.test(value)) throw new HttpError(400, 'Neteisingas darbuotojų skaičius');
    if (f.kind === 'date' && !validTaxDate(value)) throw new HttpError(400, 'Neteisinga data');
    details[f.key] = f.kind === 'number' ? value.replace(',', '.') : value;
  }
  const moves: Record<string, string> = {};
  const lines = { B: new Set(detailLines(formSet, 'balance').map(l => l.id)), P: new Set(detailLines(formSet, 'income').map(l => l.id)) };
  for (const [key, line] of Object.entries((body.moves && typeof body.moves === 'object' ? body.moves : {}) as Record<string, unknown>)) {
    const part = /^([BP]):\d{1,10}:[DK]$/.exec(key)?.[1] as 'B' | 'P' | undefined;
    if (!part || typeof line !== 'string') throw new HttpError(400, 'Neteisingi duomenys');
    // A line of the other form set (the set was changed) is dropped, not an error.
    if (lines[part].has(line)) moves[key] = line;
  }
  db.transaction(() => {
    assertOpen(db, companyId, year);
    db.prepare(`INSERT INTO AnnualStatement(companyId,year,formSet,precision,details,moves) VALUES(?,?,?,?,?,?)
      ON CONFLICT(companyId,year) DO UPDATE SET formSet=excluded.formSet, precision=excluded.precision, details=excluded.details, moves=excluded.moves, updatedAt=datetime('now')`)
      .run(companyId, year, formSet, precision, JSON.stringify(details), JSON.stringify(moves));
  }).immediate();
}

export function approveAnnual(db: Database.Database, companyId: number, body: Record<string, unknown>, today: string = todayVilnius()) {
  const year = checkedYear(body.year);
  if (typeof body.approvedOn !== 'string' || !validTaxDate(body.approvedOn) || body.approvedOn <= `${year}-12-31` || body.approvedOn > today) throw new HttpError(400, 'Neteisinga patvirtinimo data');
  const document = typeof body.approvalDocument === 'string' ? body.approvalDocument.trim().slice(0, 100) || null : null;
  db.transaction(() => {
    assertOpen(db, companyId, year);
    if (!rowOf(db, companyId, year)) throw new HttpError(409, 'Pirmiausia išsaugokite ataskaitų duomenis');
    const draft = annualDraft(db, companyId, year, today);
    if (draft.checks.some(c => c.level === 'error')) throw new HttpError(409, 'Yra klaidų, dėl kurių ataskaitų patvirtinti negalima');
    const snapshot: Snapshot = { values: draft.values, previous: draft.previous };
    db.prepare("UPDATE AnnualStatement SET approvedOn=?, approvalDocument=?, snapshot=?, updatedAt=datetime('now') WHERE companyId=? AND year=?").run(body.approvedOn, document, JSON.stringify(snapshot), companyId, year);
  }).immediate();
}

export function reopenAnnual(db: Database.Database, companyId: number, body: Record<string, unknown>) {
  const year = checkedYear(body.year);
  const done = db.prepare("UPDATE AnnualStatement SET approvedOn=NULL, approvalDocument=NULL, snapshot=NULL, updatedAt=datetime('now') WHERE companyId=? AND year=? AND approvedOn IS NOT NULL").run(companyId, year);
  if (!done.changes) throw new HttpError(404, 'Šių metų ataskaitos nepatvirtintos');
}

export { BALANCE, INCOME };
