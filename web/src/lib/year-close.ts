import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { pln204Draft } from './pln204';
import { NOT_CLOSING_SQL } from './year-close-sql';
export { isClosingEntry, NOT_CLOSING_SQL } from './year-close-sql';

// Year-end closing. Three kinds of general ledger entries, all dated by the program and removable together while the period is open:
//  - 'CIT': the corporate income tax of the year, D 6900 / K 4470 on 31 December (a real expense: it stays in the income statement);
//  - 'YEAR_CLOSE': every income (class 5) and expense (class 6) account of the year closed to the result of the year (3411) on 31 December;
//  - 'YEAR_CLOSE_TRANSFER': optionally, the result moved from 3411 to the result of previous years (3421) on 1 January of the next year.
// Statements and the PLN204 draft ignore the 'YEAR_CLOSE' entries, so a closed year still shows its revenue and expenses.

export const ACCOUNTS = {
  citExpense: ['6900', 'Ataskaitinių metų pelno ir panašūs mokesčiai'],
  citLiability: ['4470', 'Pelno mokesčio įsipareigojimai'],
  result: ['3411', 'Pelno (nuostolių) ataskaitoje pripažintas ataskaitinių metų grynasis pelnas (nuostoliai)'],
  previous: ['3421', 'Pelno (nuostolių) ataskaitoje pripažintas ankstesnių metų pelnas (nuostoliai)'],
} as const;

const cents = (v: number) => Math.round(v * 100);
const r2 = (v: number) => Math.round(v * 100) / 100;

function checkYear(year: unknown): number {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new HttpError(400, 'Neteisingi metai');
  return y;
}

function lockedThrough(db: Database.Database, companyId: number): string | null {
  return (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;
}

// Net balance of each class 5 and 6 account for the year, without the closing entries (positive = debit balance).
function resultBalances(db: Database.Database, companyId: number, year: number) {
  const rows = db.prepare(`SELECT account, ROUND(SUM(amount),2) AS net FROM (
      SELECT debitAccount AS account, amount FROM GeneralEntry WHERE companyId=@c AND date BETWEEN @from AND @to AND ${NOT_CLOSING_SQL}
      UNION ALL SELECT creditAccount, -amount FROM GeneralEntry WHERE companyId=@c AND date BETWEEN @from AND @to AND ${NOT_CLOSING_SQL})
    WHERE substr(account,1,1) IN ('5','6') GROUP BY account HAVING ABS(SUM(amount)) >= 0.005 ORDER BY account`)
    .all({ c: companyId, from: `${year}-01-01`, to: `${year}-12-31T23:59:59` }) as { account: string; net: number }[];
  return rows.map(r => ({ account: r.account, net: r2(r.net) }));
}

/** The year has income or expenses that no closing has moved to the result. */
export const hasOpenYear = (db: Database.Database, companyId: number, year: number) => resultBalances(db, companyId, year).length > 0
  && !db.prepare("SELECT 1 FROM GeneralEntry WHERE companyId=? AND sourceType='YEAR_CLOSE' AND date BETWEEN ? AND ?").get(companyId, `${year}-01-01`, `${year}-12-31T23:59:59`);

// True when the closing entries no longer zero the accounts: an entry of the year was added, changed or removed after the closing.
function changedSince(db: Database.Database, companyId: number, year: number, balances: { account: string; net: number }[]) {
  const closedNet = new Map<string, number>();
  for (const e of db.prepare(`SELECT debitAccount d, creditAccount c, amount a FROM GeneralEntry WHERE companyId=? AND sourceType='YEAR_CLOSE' AND date BETWEEN ? AND ?`).all(companyId, `${year}-01-01`, `${year}-12-31T23:59:59`) as { d: string; c: string; a: number }[]) {
    closedNet.set(e.d, (closedNet.get(e.d) || 0) + e.a);
    closedNet.set(e.c, (closedNet.get(e.c) || 0) - e.a);
  }
  const accounts = new Set([...balances.map(b => b.account), ...[...closedNet.keys()].filter(a => /^[56]/.test(a))]);
  const net = new Map(balances.map(b => [b.account, b.net]));
  return [...accounts].some(a => cents((net.get(a) || 0) + (closedNet.get(a) || 0)) !== 0);
}

export function yearCloseStatus(db: Database.Database, companyId: number, yearInput: unknown, opts: { tariffCode?: '1' | '2' | '3' } = {}) {
  const year = checkYear(yearInput);
  const names = new Map((db.prepare('SELECT code, name FROM ChartOfAccount').all() as { code: string; name: string }[]).map(a => [a.code, a.name]));
  const balances = resultBalances(db, companyId, year);
  const closing = db.prepare(`SELECT COUNT(*) n, MAX(createdAt) at FROM GeneralEntry WHERE companyId=? AND sourceType='YEAR_CLOSE' AND date BETWEEN ? AND ?`).get(companyId, `${year}-01-01`, `${year}-12-31T23:59:59`) as { n: number; at: string | null };
  const transfer = db.prepare(`SELECT COUNT(*) n FROM GeneralEntry WHERE companyId=? AND sourceType='YEAR_CLOSE_TRANSFER' AND date=?`).get(companyId, `${year + 1}-01-01`) as { n: number };
  const citPosted = r2(balances.filter(b => b.account.startsWith('69')).reduce((a, b) => a + b.net, 0));
  const profitBeforeTax = r2(-balances.filter(b => !b.account.startsWith('69')).reduce((a, b) => a + b.net, 0));
  const draft = pln204Draft(db, companyId, year, { tariffCode: opts.tariffCode });
  const lock = lockedThrough(db, companyId);
  const closed = closing.n > 0;
  return {
    year,
    closed,
    closedAt: closing.at,
    transferred: transfer.n > 0,
    locked: Boolean(lock && lock >= `${year}-12-31`),
    lockedThrough: lock,
    profitBeforeTax,
    // Nothing left to close = the year was closed in another program: its tax was dealt with there.
    cit: { suggested: balances.length ? draft.fields.f55 : 0, rate: draft.citRate, tariffCode: draft.tariffCode, posted: citPosted, provisional: draft.provisional },
    netResult: r2(profitBeforeTax - citPosted),
    // After closing every line should be 0; a balance left means entries were added or changed after the closing.
    lines: balances.map(b => ({ account: b.account, name: names.get(b.account) || '', balance: b.net })),
    changedAfterClosing: closed && changedSince(db, companyId, year, balances),
  };
}

function ensureAccounts(db: Database.Database) {
  const insert = db.prepare('INSERT INTO ChartOfAccount(code, name) SELECT ?, ? WHERE NOT EXISTS(SELECT 1 FROM ChartOfAccount WHERE code=?)');
  for (const [code, name] of Object.values(ACCOUNTS)) insert.run(code, name, code);
}

// Posts the corporate income tax (citAmount: the amount to add now, 0 = none) and the closing entries; optionally the transfer to 3421.
export function closeYear(db: Database.Database, companyId: number, yearInput: unknown, input: { citAmount?: unknown; transfer?: unknown }) {
  const year = checkYear(yearInput);
  const cit = input.citAmount === undefined || input.citAmount === null || input.citAmount === '' ? 0 : Number(input.citAmount);
  if (!Number.isFinite(cit) || cit < 0 || Math.abs(cit * 100 - Math.round(cit * 100)) > 1e-6) throw new HttpError(400, 'Neteisinga pelno mokesčio suma');
  const end = `${year}-12-31`;
  const lock = lockedThrough(db, companyId);
  if (lock && lock >= end) throw new HttpError(409, 'Metų laikotarpis uždarytas (užrakintas): atrakinkite jį prieš uždarydami metus');
  db.transaction(() => {
    if ((db.prepare(`SELECT COUNT(*) n FROM GeneralEntry WHERE companyId=? AND sourceType='YEAR_CLOSE' AND date BETWEEN ? AND ?`).get(companyId, `${year}-01-01`, `${end}T23:59:59`) as { n: number }).n)
      throw new HttpError(409, 'Šie metai jau uždaryti: pirmiausia atšaukite ankstesnį uždarymą');
    ensureAccounts(db);
    const insert = db.prepare('INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,description,sourceType,sourceId) VALUES(?,?,?,?,?,?,?,?,NULL)');
    const doc = `UŽDARYMAS-${year}`;
    if (cit > 0) insert.run(companyId, end, doc, ACCOUNTS.citExpense[0], ACCOUNTS.citLiability[0], cit, `Ataskaitinių metų pelno mokestis ${year}`, 'CIT');
    const balances = resultBalances(db, companyId, year);
    if (!balances.length) throw new HttpError(409, 'Šiais metais nėra pajamų ir sąnaudų įrašų – uždaryti nėra ko');
    for (const b of balances) {
      // A debit balance (expense) is credited, a credit balance (income) is debited; the other side is the result of the year.
      if (b.net > 0) insert.run(companyId, end, doc, ACCOUNTS.result[0], b.account, b.net, `Metų uždarymas ${year}: ${b.account}`, 'YEAR_CLOSE');
      else insert.run(companyId, end, doc, b.account, ACCOUNTS.result[0], -b.net, `Metų uždarymas ${year}: ${b.account}`, 'YEAR_CLOSE');
    }
    const result = r2(-balances.reduce((a, b) => a + b.net, 0)); // profit > 0
    if (input.transfer === true && cents(result) !== 0) {
      const [d, c] = result > 0 ? [ACCOUNTS.result[0], ACCOUNTS.previous[0]] : [ACCOUNTS.previous[0], ACCOUNTS.result[0]];
      insert.run(companyId, `${year + 1}-01-01`, doc, d, c, Math.abs(result), `${year} m. rezultatas perkeltas į ankstesnių metų rezultatą`, 'YEAR_CLOSE_TRANSFER');
    }
  }).immediate();
  return yearCloseStatus(db, companyId, year);
}

// Removes the closing of the year: the closing entries, the transfer and the tax posted by the closing. Refused while the period is locked.
export function reopenYear(db: Database.Database, companyId: number, yearInput: unknown) {
  const year = checkYear(yearInput);
  const lock = lockedThrough(db, companyId);
  if (lock && lock >= `${year}-12-31`) throw new HttpError(409, 'Metų laikotarpis uždarytas (užrakintas): atrakinkite jį prieš atšaukdami uždarymą');
  const removed = db.transaction(() => {
    let n = db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType IN ('YEAR_CLOSE','CIT') AND date BETWEEN ? AND ?`).run(companyId, `${year}-01-01`, `${year}-12-31T23:59:59`).changes;
    n += db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='YEAR_CLOSE_TRANSFER' AND date=?`).run(companyId, `${year + 1}-01-01`).changes;
    return n;
  }).immediate();
  if (!removed) throw new HttpError(404, 'Šie metai neuždaryti');
  return yearCloseStatus(db, companyId, year);
}
