import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { isWorkingDay } from './tax-calendar';
import { payrollParams } from './payroll-calc';

// Annual leave and the vacation reserve (atostoginių kaupiniai).
// - Average daily earnings: gross pay of the three calendar months before the given month divided by the working days of those
//   months (Lithuanian public holidays excluded). Full-time work in those months is assumed: the program keeps no timesheet.
// - Vacation pay: average daily earnings × working days of the leave.
// - Unused days on a date: the opening balance of the employee (or 0 from the start of employment) plus the yearly entitlement
//   pro rata to the calendar days since then, minus the annual leave taken since then.
// - Reserve: unused days × average daily earnings × (1 + employer's social insurance rate). The difference between the reserve and
//   the balance of 4485 on the date is posted D 6304 / K 4485 (increase) or D 4485 / K 6304 (decrease), sourceType 'VACATION_RESERVE'.
export const RESERVE_SOURCE = 'VACATION_RESERVE';
export const RESERVE_ACCOUNT = '4485';
export const EXPENSE_ACCOUNT = '6304';
export const KINDS = ['ANNUAL', 'UNPAID', 'OTHER'] as const;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const parse = (d: string) => Date.parse(d + 'T00:00:00Z');

export function validDate(d: unknown): d is string {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(parse(d)) && iso(parse(d)) === d;
}
function checkDate(d: unknown, message = 'Neteisinga data'): string {
  if (!validDate(d)) throw new HttpError(400, message);
  return d;
}

export function workingDaysBetween(from: string, to: string): number {
  let n = 0;
  for (let t = parse(from); t <= parse(to); t += DAY) if (isWorkingDay(iso(t))) n++;
  return n;
}

interface EmployeeRow { id: number; name: string; personalCode: string | null; startDate: string | null; endDate: string | null; active: number; contractType: string | null; accidentRate: number | null; vacationDaysPerYear: number; vacationBalanceDays: number | null; vacationBalanceDate: string | null }

function employee(db: Database.Database, companyId: number, id: number): EmployeeRow {
  const e = db.prepare('SELECT id, name, personalCode, startDate, endDate, active, contractType, accidentRate, vacationDaysPerYear, vacationBalanceDays, vacationBalanceDate FROM Employee WHERE id=? AND companyId=?').get(id, companyId) as EmployeeRow | undefined;
  if (!e) throw new HttpError(404, 'Darbuotojas nerastas');
  return e;
}

// Gross pay of one month: the program's payroll run if there is one, otherwise the imported payroll.
export function monthGross(db: Database.Database, companyId: number, e: Pick<EmployeeRow, 'id' | 'name' | 'personalCode'>, year: number, month: number): number {
  const run = db.prepare('SELECT SUM(l.gross) g, COUNT(*) n FROM PayrollRunLine l JOIN PayrollRun r ON r.id=l.runId WHERE r.companyId=? AND r.year=? AND r.month=? AND l.employeeId=?').get(companyId, year, month, e.id) as { g: number | null; n: number };
  if (run.n) return r2(run.g || 0);
  const imported = db.prepare(`SELECT SUM(pe.grossSalary) g FROM PayrollEmployee pe JOIN Payroll p ON p.id=pe.payrollId
      WHERE p.companyId=? AND p.year=? AND p.month=? AND ((? IS NOT NULL AND pe.employeeCode=?) OR pe.employeeName=?)`).get(companyId, year, month, e.personalCode, e.personalCode, e.name) as { g: number | null };
  return r2(imported.g || 0);
}

// Average daily earnings for leave starting in (year, month): the three previous calendar months.
export function dailyAverage(db: Database.Database, companyId: number, e: Pick<EmployeeRow, 'id' | 'name' | 'personalCode'>, year: number, month: number) {
  const months: { year: number; month: number; gross: number; workDays: number }[] = [];
  for (let k = 3; k >= 1; k--) {
    const d = new Date(Date.UTC(year, month - 1 - k, 1));
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    const last = iso(Date.UTC(y, m, 0));
    months.push({ year: y, month: m, gross: monthGross(db, companyId, e, y, m), workDays: workingDaysBetween(`${last.slice(0, 7)}-01`, last) });
  }
  const gross = months.reduce((a, m) => a + m.gross, 0), days = months.reduce((a, m) => a + m.workDays, 0);
  return { months, gross: r2(gross), workDays: days, daily: gross > 0 && days > 0 ? r4(gross / days) : null };
}

// Unused annual leave days on a date.
export function unusedDays(db: Database.Database, companyId: number, e: EmployeeRow, date: string) {
  const from = e.vacationBalanceDate || e.startDate;
  if (!from) return { from: null, opening: 0, accrued: 0, taken: 0, unused: null };
  const end = e.endDate && e.endDate < date ? e.endDate : date;
  const opening = e.vacationBalanceDate ? Number(e.vacationBalanceDays || 0) : 0;
  // From the start of employment the first day counts; from a balance date the days after it.
  const days = Math.max(0, (parse(end) - parse(from)) / DAY + (e.vacationBalanceDate ? 0 : 1));
  const accrued = r2(Number(e.vacationDaysPerYear) * days / 365);
  const taken = (db.prepare(`SELECT COALESCE(SUM(workDays),0) n FROM EmployeeVacation WHERE companyId=? AND employeeId=? AND kind='ANNUAL' AND dateFrom>${e.vacationBalanceDate ? '' : '='}? AND dateFrom<=?`).get(companyId, e.id, from, date) as { n: number }).n;
  return { from, opening, accrued, taken, unused: r2(opening + accrued - taken) };
}

// Employer's social insurance rate in percent on the date (unemployment, accident, guarantee and long-term care funds).
// null when the rules registry has no payroll rates for that date (the registry starts in 2026).
export function employerRate(e: Pick<EmployeeRow, 'contractType' | 'accidentRate'>, date: string): number | null {
  let p: ReturnType<typeof payrollParams>;
  try { p = payrollParams(date); } catch { return null; }
  return r4((e.contractType === 'FIXED' ? p.unemploymentFixedTerm : p.unemployment) + (e.accidentRate ?? p.accidentDefault) + p.guarantee + p.longTerm);
}

export function listVacationEmployees(db: Database.Database, companyId: number, date: string) {
  checkDate(date);
  const rows = db.prepare('SELECT id FROM Employee WHERE companyId=? ORDER BY active DESC, name').all(companyId) as { id: number }[];
  return rows.map(({ id }) => {
    const e = employee(db, companyId, id);
    return { id: e.id, name: e.name, active: e.active, startDate: e.startDate, endDate: e.endDate, vacationDaysPerYear: e.vacationDaysPerYear, vacationBalanceDays: e.vacationBalanceDays, vacationBalanceDate: e.vacationBalanceDate, ...unusedDays(db, companyId, e, date) };
  });
}

export function saveVacationSettings(db: Database.Database, companyId: number, id: number, input: { vacationDaysPerYear?: unknown; vacationBalanceDays?: unknown; vacationBalanceDate?: unknown }) {
  employee(db, companyId, id);
  const perYear = Number(input.vacationDaysPerYear);
  if (!Number.isFinite(perYear) || perYear < 0 || perYear > 100) throw new HttpError(400, 'Neteisingas atostogų dienų skaičius');
  const date = input.vacationBalanceDate === null || input.vacationBalanceDate === '' || input.vacationBalanceDate === undefined ? null : checkDate(input.vacationBalanceDate);
  const balance = date === null ? null : Number(input.vacationBalanceDays);
  if (balance !== null && (!Number.isFinite(balance) || Math.abs(balance) > 1000)) throw new HttpError(400, 'Neteisingas atostogų dienų skaičius');
  db.prepare('UPDATE Employee SET vacationDaysPerYear=?, vacationBalanceDays=?, vacationBalanceDate=?, updatedAt=datetime(\'now\') WHERE id=? AND companyId=?').run(perYear, balance, date, id, companyId);
}

// Proposal for a leave: working days, average daily earnings and pay. `workDays` may be typed (part days, a six-day week).
export function vacationProposal(db: Database.Database, companyId: number, input: { employeeId?: unknown; dateFrom?: unknown; dateTo?: unknown }) {
  const e = employee(db, companyId, Number(input.employeeId));
  const from = checkDate(input.dateFrom), to = checkDate(input.dateTo);
  if (to < from) throw new HttpError(400, 'Atostogų pabaiga ankstesnė už pradžią');
  const workDays = workingDaysBetween(from, to);
  const avg = dailyAverage(db, companyId, e, Number(from.slice(0, 4)), Number(from.slice(5, 7)));
  return { employeeId: e.id, dateFrom: from, dateTo: to, workDays, average: avg, pay: avg.daily === null ? null : r2(avg.daily * workDays), unusedBefore: unusedDays(db, companyId, e, from).unused };
}

export function addVacation(db: Database.Database, companyId: number, input: { employeeId?: unknown; dateFrom?: unknown; dateTo?: unknown; kind?: unknown; workDays?: unknown; dailyAverage?: unknown; note?: unknown }) {
  const proposal = vacationProposal(db, companyId, input);
  const kind = (KINDS as readonly string[]).includes(input.kind as string) ? input.kind as string : 'ANNUAL';
  const workDays = input.workDays === undefined || input.workDays === '' || input.workDays === null ? proposal.workDays : Number(input.workDays);
  if (!Number.isFinite(workDays) || workDays <= 0 || workDays > 366) throw new HttpError(400, 'Neteisingas atostogų dienų skaičius');
  const typedDaily = input.dailyAverage === undefined || input.dailyAverage === '' || input.dailyAverage === null ? null : Number(input.dailyAverage);
  if (typedDaily !== null && (!Number.isFinite(typedDaily) || typedDaily < 0)) throw new HttpError(400, 'Neteisingas vidutinis dienos darbo užmokestis');
  const daily = kind === 'UNPAID' ? null : typedDaily ?? proposal.average.daily;
  const overlap = db.prepare('SELECT 1 FROM EmployeeVacation WHERE companyId=? AND employeeId=? AND dateFrom<=? AND dateTo>=?').get(companyId, proposal.employeeId, proposal.dateTo, proposal.dateFrom);
  if (overlap) throw new HttpError(409, 'Šiam laikotarpiui darbuotojas jau turi atostogų');
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 500) || null : null;
  return Number(db.prepare('INSERT INTO EmployeeVacation(companyId, employeeId, dateFrom, dateTo, kind, workDays, dailyAverage, pay, note) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(companyId, proposal.employeeId, proposal.dateFrom, proposal.dateTo, kind, workDays, daily, daily === null ? null : r2(daily * workDays), note).lastInsertRowid);
}

export function deleteVacation(db: Database.Database, companyId: number, id: number) {
  if (!db.prepare('DELETE FROM EmployeeVacation WHERE id=? AND companyId=?').run(id, companyId).changes) throw new HttpError(404, 'Įrašas nerastas');
}

export function listVacations(db: Database.Database, companyId: number, year: number) {
  return db.prepare(`SELECT v.id, v.employeeId, e.name employeeName, v.dateFrom, v.dateTo, v.kind, v.workDays, v.dailyAverage, v.pay, v.note
      FROM EmployeeVacation v JOIN Employee e ON e.id=v.employeeId WHERE v.companyId=? AND (substr(v.dateFrom,1,4)=? OR substr(v.dateTo,1,4)=?) ORDER BY v.dateFrom DESC, e.name`).all(companyId, String(year), String(year));
}

const reserveDoc = (date: string) => `ATOSTOGINIAI-${date}`;

// The reserve on a date per employee, the balance of 4485 before this date's own entry and the difference to post.
export function reserveProposal(db: Database.Database, companyId: number, dateInput: unknown) {
  const date = checkDate(dateInput);
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  // The average of the three months up to and including the month of the date.
  const next = new Date(Date.UTC(y, m, 1));
  const lines = (db.prepare('SELECT id FROM Employee WHERE companyId=? AND (startDate IS NULL OR startDate<=?) AND (endDate IS NULL OR endDate>=?) ORDER BY name').all(companyId, date, date) as { id: number }[]).map(({ id }) => {
    const e = employee(db, companyId, id);
    const days = unusedDays(db, companyId, e, date);
    const avg = dailyAverage(db, companyId, e, next.getUTCFullYear(), next.getUTCMonth() + 1);
    const rate = employerRate(e, date);
    const unused = days.unused === null ? null : Math.max(0, days.unused);
    const base = unused === null || avg.daily === null ? null : r2(unused * avg.daily);
    return { employeeId: e.id, name: e.name, unused, daily: avg.daily, rate, base, reserve: base === null || rate === null ? null : r2(base * (1 + rate / 100)),
      missing: days.from === null ? 'start' : avg.daily === null ? 'earnings' : rate === null ? 'rate' : null };
  });
  const total = r2(lines.reduce((a, l) => a + (l.reserve ?? 0), 0));
  const own = db.prepare(`SELECT id, debitAccount, amount FROM GeneralEntry WHERE companyId=? AND sourceType='${RESERVE_SOURCE}' AND docNumber=?`).all(companyId, reserveDoc(date)) as { id: number; debitAccount: string; amount: number }[];
  const balance = (db.prepare(`SELECT ROUND(COALESCE(SUM(CASE WHEN creditAccount='${RESERVE_ACCOUNT}' THEN amount ELSE 0 END),0) - COALESCE(SUM(CASE WHEN debitAccount='${RESERVE_ACCOUNT}' THEN amount ELSE 0 END),0), 2) b
      FROM GeneralEntry WHERE companyId=? AND date<=? AND (debitAccount='${RESERVE_ACCOUNT}' OR creditAccount='${RESERVE_ACCOUNT}') AND NOT (sourceType='${RESERVE_SOURCE}' AND docNumber=?)`).get(companyId, date + 'T23:59:59', reserveDoc(date)) as { b: number }).b;
  const posted = own.length ? r2(own.reduce((a, o) => a + (o.debitAccount === RESERVE_ACCOUNT ? -o.amount : o.amount), 0)) : null;
  const lockedThrough = (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;
  // Posting is refused while a line with unused days cannot be valued: the total would understate the reserve.
  const incomplete = lines.some(l => l.reserve === null && l.unused !== null && l.unused > 0);
  return { date, lines, total, incomplete, balance, difference: r2(total - balance), posted, locked: Boolean(lockedThrough && lockedThrough >= date) };
}

export function postReserve(db: Database.Database, companyId: number, dateInput: unknown) {
  db.transaction(() => {
    const p = reserveProposal(db, companyId, dateInput);
    if (p.locked) throw new HttpError(409, 'Laikotarpis užrakintas: kaupinių keisti negalima');
    if (p.posted !== null) throw new HttpError(409, 'Šios datos kaupiniai jau įregistruoti: pirmiausia juos atšaukite');
    if (p.incomplete) throw new HttpError(409, 'Ne visiems darbuotojams apskaičiuoti kaupiniai: papildykite trūkstamus duomenis');
    if (Math.round(p.difference * 100) === 0) throw new HttpError(409, 'Kaupiniai nepasikeitė: registruoti nėra ko');
    const ensure = db.prepare('INSERT INTO ChartOfAccount(code, name) SELECT ?, ? WHERE NOT EXISTS(SELECT 1 FROM ChartOfAccount WHERE code=?)');
    ensure.run(RESERVE_ACCOUNT, 'Atostoginių kaupiniai', RESERVE_ACCOUNT);
    ensure.run(EXPENSE_ACCOUNT, 'Darbuotojų darbo užmokesčio ir su juo susijusios sąnaudos', EXPENSE_ACCOUNT);
    const [debit, credit] = p.difference > 0 ? [EXPENSE_ACCOUNT, RESERVE_ACCOUNT] : [RESERVE_ACCOUNT, EXPENSE_ACCOUNT];
    db.prepare(`INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,description,sourceType,sourceId,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,'${RESERVE_SOURCE}',NULL,datetime('now'),datetime('now'))`)
      .run(companyId, p.date, reserveDoc(p.date), debit, credit, Math.abs(p.difference), `Atostoginių kaupinių ${p.difference > 0 ? 'padidėjimas' : 'sumažėjimas'} iki ${p.total.toFixed(2)} EUR`);
  }).immediate();
  return reserveProposal(db, companyId, dateInput);
}

export function cancelReserve(db: Database.Database, companyId: number, dateInput: unknown) {
  const date = checkDate(dateInput);
  if (!db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='${RESERVE_SOURCE}' AND docNumber=?`).run(companyId, reserveDoc(date)).changes) throw new HttpError(404, 'Šios datos kaupiniai neįregistruoti');
  return reserveProposal(db, companyId, date);
}
