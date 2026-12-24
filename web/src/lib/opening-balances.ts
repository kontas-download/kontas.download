import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { money, type OpeningLine } from './opening-parse';
export { parseOpeningText, type OpeningLine } from './opening-parse';

// A wrong line: the message is a translatable text, `line` (1-based) tells which line.
export class OpeningLineError extends HttpError {
  constructor(public line: number, message: string) { super(400, message); }
}

// Opening balances: the account balances on the day the company starts keeping its books in the program.
// Each line becomes one entry against the summary account 390 on the opening date (debit balance D account / K 390,
// credit balance D 390 / K account), sourceType 'OPENING'. Debits must equal credits, so 390 ends at zero.
// The whole set is replaced at once; it can be removed while the period is not locked.
export const OPENING_SOURCE = 'OPENING';
export const OPENING_COUNTER = '390';
const DOC = 'PRADINIAI LIKUČIAI';
const cents = (v: number) => Math.round(v * 100);


function checkDate(value: unknown): string {
  const d = typeof value === 'string' ? value : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z')) || new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) !== d) throw new HttpError(400, 'Neteisinga data');
  return d;
}

export function openingState(db: Database.Database, companyId: number) {
  const rows = db.prepare(`SELECT id, date, debitAccount, creditAccount, amount, clientId, clientName FROM GeneralEntry WHERE companyId=? AND sourceType='${OPENING_SOURCE}' ORDER BY id`).all(companyId) as { id: number; date: string; debitAccount: string; creditAccount: string; amount: number; clientId: number | null; clientName: string | null }[];
  const date = rows[0]?.date ?? null;
  const lines: OpeningLine[] = rows.map(r => r.debitAccount === OPENING_COUNTER
    ? { account: r.creditAccount, debit: 0, credit: r.amount, clientId: r.clientId, clientName: r.clientName }
    : { account: r.debitAccount, debit: r.amount, credit: 0, clientId: r.clientId, clientName: r.clientName });
  const lockedThrough = (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;
  const first = db.prepare(`SELECT MIN(date) d FROM GeneralEntry WHERE companyId=? AND sourceType<>'${OPENING_SOURCE}'`).get(companyId) as { d: string | null };
  return { date, lines, firstEntryDate: first.d, lockedThrough, locked: Boolean(date && lockedThrough && lockedThrough >= date) };
}

// Entries of other kinds dated before the opening date: the history is already in the books and the opening balances would double it.
export function entriesBefore(db: Database.Database, companyId: number, date: string): number {
  return (db.prepare(`SELECT COUNT(*) n FROM GeneralEntry WHERE companyId=? AND date<? AND sourceType<>'${OPENING_SOURCE}'`).get(companyId, date) as { n: number }).n;
}

export function saveOpening(db: Database.Database, companyId: number, input: { date?: unknown; lines?: unknown }) {
  const date = checkDate(input.date);
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new HttpError(400, 'Įveskite bent vieną likutį');
  if (input.lines.length > 2000) throw new HttpError(400, 'Per daug eilučių');
  const accounts = new Set((db.prepare('SELECT code FROM ChartOfAccount').all() as { code: string }[]).map(a => a.code));
  const lines: OpeningLine[] = [];
  const fail = (i: number, message: string): never => { throw new OpeningLineError(i + 1, message); };
  input.lines.forEach((raw: unknown, i: number) => {
    const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const account = typeof l.account === 'string' ? l.account.trim() : '';
    const debit = money(l.debit), credit = money(l.credit);
    if (!accounts.has(account)) fail(i, 'Tokios sąskaitos sąskaitų plane nėra');
    else if (account === OPENING_COUNTER) fail(i, 'Sąskaita 390 naudojama kaip priešinga pradinių likučių sąskaita');
    if (debit === null) fail(i, 'Neteisinga suma');
    if (credit === null) fail(i, 'Neteisinga suma');
    if (debit !== null && credit !== null && cents(debit) > 0 && cents(credit) > 0) fail(i, 'Eilutėje nurodykite debetą arba kreditą, ne abu');
    const clientId = l.clientId === undefined || l.clientId === null || l.clientId === '' ? null : Number(l.clientId);
    if (clientId !== null && !(Number.isSafeInteger(clientId) && db.prepare('SELECT 1 FROM Client WHERE id=? AND companyId=?').get(clientId, companyId))) fail(i, 'Kontrahentas nerastas');
    const clientName = typeof l.clientName === 'string' && l.clientName.trim() ? l.clientName.trim().slice(0, 200) : null;
    // A typed name that matches exactly one counterparty of the company links the line to it (acts and debts by client).
    const byName = clientId === null && clientName ? db.prepare('SELECT id FROM Client WHERE companyId=? AND name=? LIMIT 2').all(companyId, clientName) as { id: number }[] : [];
    if (debit !== null && credit !== null && (cents(debit) > 0 || cents(credit) > 0)) lines.push({ account, debit, credit, clientId: clientId ?? (byName.length === 1 ? byName[0].id : null), clientName });
  });
  if (!lines.length) throw new HttpError(400, 'Įveskite bent vieną likutį');
  const debit = lines.reduce((a, l) => a + cents(l.debit), 0), credit = lines.reduce((a, l) => a + cents(l.credit), 0);
  if (debit !== credit) throw new HttpError(400, 'Pradinių likučių debetas nelygus kreditui');
  db.transaction(() => {
    db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='${OPENING_SOURCE}'`).run(companyId);
    const insert = db.prepare(`INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,clientId,clientName,description,sourceType,sourceId,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,'${OPENING_SOURCE}',NULL,datetime('now'),datetime('now'))`);
    const nameOf = db.prepare('SELECT name FROM Client WHERE id=?');
    for (const l of lines) {
      const clientName = l.clientName ?? (l.clientId ? (nameOf.get(l.clientId) as { name: string } | undefined)?.name ?? null : null);
      if (cents(l.debit) > 0) insert.run(companyId, date, DOC, l.account, OPENING_COUNTER, l.debit, l.clientId ?? null, clientName, `Pradinis likutis ${l.account}`);
      else insert.run(companyId, date, DOC, OPENING_COUNTER, l.account, l.credit, l.clientId ?? null, clientName, `Pradinis likutis ${l.account}`);
    }
  }).immediate();
  return openingState(db, companyId);
}

export function clearOpening(db: Database.Database, companyId: number) {
  const removed = db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='${OPENING_SOURCE}'`).run(companyId).changes;
  if (!removed) throw new HttpError(404, 'Pradinių likučių nėra');
  return openingState(db, companyId);
}

// Opening customer (2410) and supplier (4430) debts of one counterparty up to a date, for the reconciliation act.
export function openingDebts(db: Database.Database, companyId: number, asOf: string, clientId: number | null, clientName: string | null) {
  if (!clientId && !clientName) return [];
  return db.prepare(`SELECT id, date, debitAccount, creditAccount, amount FROM GeneralEntry
      WHERE companyId=? AND sourceType='${OPENING_SOURCE}' AND date<=? AND (debitAccount IN ('2410','4430') OR creditAccount IN ('2410','4430'))
        AND ((? IS NOT NULL AND clientId=?) OR (? IS NOT NULL AND clientName=?)) ORDER BY id`)
    .all(companyId, asOf, clientId, clientId, clientName, clientName) as { id: number; date: string; debitAccount: string; creditAccount: string; amount: number }[];
}
