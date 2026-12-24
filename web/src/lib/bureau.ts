import type Database from 'better-sqlite3';
import { approvalQueue } from './approvals';
import { unallocatedTransactions } from './payments';
import { documentCounts } from './purchase-recognition';
import { receivables } from './receivables';
import { addDays } from './recurring';
import { calendarEvents } from './tax-calendar';
import { hasOpenYear } from './year-close';

/** Deadlines are looked for this far back (as in the tax calendar) and ahead. */
const BACK = 60, AHEAD = 30;
export interface BureauDeadline { code: string; periodStart: string; periodEnd: string; due: string; overdue: boolean }
export interface BureauFigures {
  deadlines: BureauDeadline[];
  documents: number;
  payments: number; paymentsSum: number; bankThrough: string | null;
  approvals: number; approvalsMine: number;
  overdueInvoices: number; overdueSum: number;
  lockedThrough: string | null; openMonths: number | null; openYear: number | null;
}
/** `figures` is null when the data of the company could not be read; the other companies are shown all the same. */
export interface BureauRow { id: number; name: string; code: string | null; figures: BureauFigures | null }

/** Finished months after the lock date: null when nothing has been locked yet. */
export function openMonths(lockedThrough: string | null, today: string): number | null {
  if (!lockedThrough) return null;
  const index = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  // A lock on the last day of a month covers that month; one in the middle of it does not.
  const firstOpen = index(addDays(lockedThrough, 1));
  return Math.max(0, index(today) - firstOpen);
}

function figures(db: Database.Database, companyId: number, userId: number, today: string): BureauFigures {
  const payments = unallocatedTransactions(db, companyId), queue = approvalQueue(db, companyId, userId);
  const late = receivables(db, companyId, today).filter(r => r.daysOverdue > 0);
  const lockedThrough = (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;
  const lastYear = Number(today.slice(0, 4)) - 1;
  const sum = (list: number[]) => Math.round(list.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    deadlines: calendarEvents(db, companyId, addDays(today, -BACK), addDays(today, AHEAD), today).filter(e => !e.done)
      .map(e => ({ code: e.code, periodStart: e.periodStart, periodEnd: e.periodEnd, due: e.dueNominal, overdue: e.dueNominal < today })),
    documents: documentCounts(companyId).awaiting,
    payments: payments.length, paymentsSum: sum(payments.map(p => p.remaining)),
    bankThrough: (db.prepare('SELECT MAX(substr(date,1,10)) d FROM BankTransaction WHERE companyId=?').get(companyId) as { d: string | null }).d,
    approvals: queue.filter(r => r.state === 'PENDING').length, approvalsMine: queue.filter(r => r.mine).length,
    overdueInvoices: late.length, overdueSum: sum(late.map(r => r.balance)),
    lockedThrough, openMonths: openMonths(lockedThrough, today), openYear: hasOpenYear(db, companyId, lastYear) ? lastYear : null,
  };
}

/** All companies on one page: the most urgent deadline first, then by name. */
export function bureauOverview(db: Database.Database, userId: number, today: string): BureauRow[] {
  const companies = db.prepare('SELECT id, name, code FROM Company').all() as { id: number; name: string; code: string | null }[];
  const rows = companies.map((c): BureauRow => {
    try { return { ...c, figures: figures(db, c.id, userId, today) }; }
    catch (err) { console.error(`Bureau overview, company ${c.id}:`, err); return { ...c, figures: null }; }
  });
  const urgency = (r: BureauRow) => r.figures ? r.figures.deadlines[0]?.due ?? '9999' : '';
  return rows.sort((a, b) => urgency(a).localeCompare(urgency(b)) || a.name.localeCompare(b.name, 'lt'));
}
