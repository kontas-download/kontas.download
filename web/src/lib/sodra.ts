import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { todayVilnius } from './dates';
import { validTaxDate } from './tax';
import { isWorkingDay, nextWorkingDay } from './tax-calendar';
import { payrollDate, type PayrollParams, type Payslip } from './payroll-calc';
import { CONTRACT_TYPES, LABOUR_CODE_GROUNDS, build1SdFfdata, build2SdFfdata, buildSamFfdata, contribution, type Insurer, type Person, type SamRow } from './sodra-forms';
import sodraMessages from './i18n/messages/sodra';

// Drafts of the Sodra notices: SAM of a month from the posted payroll run, 1-SD and 2-SD from the employee card. The person downloads
// the file and submits it in EDAS. Missing data blocks the file; what the program cannot judge is reported, not guessed.
export interface SodraIssue { level: 'error' | 'warning'; code: string; params?: Record<string, string> }
export interface SodraFile { name: string; content: string }
export interface SodraSettings { insurerCode: string | null; managerName: string | null; preparer: string | null }
export interface EmployeeSodra {
  firstName: string | null; lastName: string | null; insuranceSeries: string | null; insuranceNumber: string | null;
  foreigner: number; birthDate: string | null; foreignCode: string | null; professionCode: string | null; contractCode: string | null;
  endLaw: string | null; endLawName: string | null; endArticle: string | null; endPart: string | null; endPoint: string | null; endMonths: number | null;
}
export interface SamDraft {
  year: number; month: number; rows: (SamRow & { employeeId: number; name: string })[];
  totals: { income: number; payment: number }; issues: SodraIssue[]; file: SodraFile | null;
}
export interface PersonNotice { due: string; issues: SodraIssue[]; file: SodraFile | null }
export interface SodraEmployee {
  id: number; name: string; startDate: string | null; endDate: string | null; details: EmployeeSodra;
  start: PersonNotice | null; end: PersonNotice | null;
}

interface EmployeeRow { id: number; name: string; personalCode: string | null; contractType: 'OPEN' | 'FIXED'; startDate: string | null; endDate: string | null; active: number; employmentKind: 'EMPLOYMENT' | 'SERVICE' }
interface LineRow { employeeId: number; employeeName: string; gross: number; sodraBase: number; settingsJson: string; resultJson: string; employeeContributions: number; employerContributions: number }

const EMPTY: EmployeeSodra = {
  firstName: null, lastName: null, insuranceSeries: null, insuranceNumber: null, foreigner: 0, birthDate: null, foreignCode: null, professionCode: null,
  contractCode: null, endLaw: null, endLawName: null, endArticle: null, endPart: null, endPoint: null, endMonths: null,
};
const DETAIL_COLUMNS = Object.keys(EMPTY) as (keyof EmployeeSodra)[];
const error = (code: string, params?: Record<string, string>): SodraIssue => ({ level: 'error', code, ...(params ? { params } : {}) });
const warning = (code: string, params?: Record<string, string>): SodraIssue => ({ level: 'warning', code, ...(params ? { params } : {}) });
const hasError = (issues: SodraIssue[]) => issues.some(i => i.level === 'error');

// Lithuanian text of an issue, for the tax calendar (the Sodra page translates the codes itself).
export const issueText = (issue: SodraIssue) =>
  ((sodraMessages.lt as Record<string, string>)[`issue_${issue.code}`] ?? issue.code).replace(/\{(\w+)\}/g, (all, key) => issue.params?.[key] ?? all);

// ---------- Settings ----------

const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

export function sodraSettings(db: Database.Database, companyId: number): SodraSettings {
  return db.prepare('SELECT insurerCode, managerName, preparer FROM SodraSettings WHERE companyId=?').get(companyId) as SodraSettings | undefined
    ?? { insurerCode: null, managerName: null, preparer: null };
}
export function saveSodraSettings(db: Database.Database, companyId: number, body: Record<string, unknown>) {
  const insurerCode = text(body.insurerCode, 20);
  if (insurerCode && !/^\d{5,7}$/.test(insurerCode)) throw new HttpError(400, 'Draudėjo kodą sudaro 5–7 skaitmenys');
  db.prepare('INSERT OR REPLACE INTO SodraSettings(companyId,insurerCode,managerName,preparer) VALUES(?,?,?,?)').run(companyId, insurerCode, text(body.managerName, 68), text(body.preparer, 68));
}

const details = (db: Database.Database, companyId: number, id: number): EmployeeSodra =>
  db.prepare(`SELECT ${DETAIL_COLUMNS.join(',')} FROM EmployeeSodra WHERE employeeId=? AND companyId=?`).get(id, companyId) as EmployeeSodra | undefined ?? EMPTY;

export function saveEmployeeSodra(db: Database.Database, companyId: number, body: Record<string, unknown>) {
  const id = Number(body.employeeId);
  if (!db.prepare('SELECT 1 FROM Employee WHERE id=? AND companyId=?').get(id, companyId)) throw new HttpError(404, 'Darbuotojas nerastas');
  const row: EmployeeSodra = {
    firstName: text(body.firstName, 68), lastName: text(body.lastName, 68),
    insuranceSeries: text(body.insuranceSeries, 10)?.toLocaleUpperCase('lt') ?? null, insuranceNumber: text(body.insuranceNumber, 20),
    foreigner: body.foreigner === true ? 1 : 0, birthDate: text(body.birthDate, 10), foreignCode: text(body.foreignCode, 20),
    professionCode: text(body.professionCode, 10), contractCode: text(body.contractCode, 3),
    endLaw: null, endLawName: null, endArticle: null, endPart: null, endPoint: null, endMonths: null,
  };
  if ((row.firstName === null) !== (row.lastName === null)) throw new HttpError(400, 'Nurodykite ir vardą, ir pavardę');
  if ((row.insuranceSeries || row.insuranceNumber) && !(/^\p{Lu}{1,2}$/u.test(row.insuranceSeries ?? '') && /^\d{1,7}$/.test(row.insuranceNumber ?? ''))) throw new HttpError(400, 'Neteisingas asmens socialinio draudimo numeris: nurodykite seriją (raidės) ir numerį (iki 7 skaitmenų)');
  if (row.birthDate && !validTaxDate(row.birthDate)) throw new HttpError(400, 'Neteisinga gimimo data');
  if (row.foreignCode && !/^9\d{10}$/.test(row.foreignCode)) throw new HttpError(400, 'Užsieniečio (ILTU) kodą sudaro 11 skaitmenų, pirmasis – 9');
  if (row.professionCode && !/^\d{4}$/.test(row.professionCode)) throw new HttpError(400, 'Profesijos kodą sudaro 4 skaitmenys');
  if (row.contractCode && !Object.hasOwn(CONTRACT_TYPES, row.contractCode)) throw new HttpError(400, 'Neteisinga darbo sutarties rūšis');
  // Ground of dismissal: "article.part.point" of the Labour Code, or another act named by hand.
  const ground = text(body.endGround, 20);
  if (ground === 'OTHER') {
    Object.assign(row, { endLaw: 'K99', endLawName: text(body.endLawName, 58), endArticle: text(body.endArticle, 5), endPart: text(body.endPart, 2), endPoint: text(body.endPoint, 2) });
    if (!row.endLawName || !row.endArticle) throw new HttpError(400, 'Nurodykite teisės akto pavadinimą ir straipsnį');
  } else if (ground) {
    if (!LABOUR_CODE_GROUNDS.includes(ground)) throw new HttpError(400, 'Neteisingas atleidimo pagrindas');
    const [article, part, point] = ground.split('.');
    Object.assign(row, { endLaw: 'K01', endLawName: 'Darbo kodeksas', endArticle: article, endPart: part || null, endPoint: point || null });
  }
  if (body.endMonths !== null && body.endMonths !== undefined && String(body.endMonths).trim() !== '') {
    const months = Number(String(body.endMonths).replace(',', '.'));
    if (!Number.isFinite(months) || months < 0 || months > 99 || Math.abs(months * 100 - Math.round(months * 100)) > 1e-6) throw new HttpError(400, 'Neteisingas išeitinės išmokos mėnesių skaičius (iki dviejų skaitmenų po kablelio)');
    row.endMonths = months;
  }
  db.prepare(`INSERT OR REPLACE INTO EmployeeSodra(employeeId,companyId,${DETAIL_COLUMNS.join(',')}) VALUES(?,?,${DETAIL_COLUMNS.map(() => '?').join(',')})`)
    .run(id, companyId, ...DETAIL_COLUMNS.map(c => row[c]));
}

// ---------- Common checks ----------

function insurer(db: Database.Database, companyId: number, issues: SodraIssue[]): Insurer {
  const c = db.prepare('SELECT name, code, phone, address FROM Company WHERE id=?').get(companyId) as { name: string; code: string | null; phone: string | null; address: string | null };
  const s = sodraSettings(db, companyId);
  const code = (c.code || '').trim();
  if (!/^(\d{7}|\d{9})$/.test(code)) issues.push(error('companyCode'));
  if (!c.address?.trim()) issues.push(error('companyAddress'));
  if (!s.managerName || !s.preparer) issues.push(error('signatories'));
  // The phone is optional, but the form refuses other characters.
  const phone = (c.phone || '').replace(/[^\d+()\- ]/g, '').trim();
  return { name: c.name, code, insurerCode: s.insurerCode ?? '', phone: phone.length > 15 ? phone.replace(/[^\d+]/g, '') : phone, address: c.address ?? '', manager: s.managerName ?? '', preparer: s.preparer ?? '' };
}

// Check digit of the Lithuanian personal code; Sodra only warns about it.
export function personalCodeOk(code: string): boolean {
  const d = [...code].map(Number);
  const rest = (weights: number[]) => weights.reduce((s, w, i) => s + w * d[i], 0) % 11;
  let check = rest([1, 2, 3, 4, 5, 6, 7, 8, 9, 1]);
  if (check === 10) check = rest([3, 4, 5, 6, 7, 8, 9, 1, 2, 3]) % 10;
  return check === d[10];
}

// The card holds one name: the first of exactly two words is taken as the given name until the names are entered separately.
export function splitName(name: string, d: Pick<EmployeeSodra, 'firstName' | 'lastName'>): { firstName: string; lastName: string; guessed: boolean } | null {
  if (d.firstName && d.lastName) return { firstName: d.firstName, lastName: d.lastName, guessed: false };
  const words = name.trim().split(/\s+/);
  return words.length === 2 ? { firstName: words[0], lastName: words[1], guessed: true } : null;
}

function personOf(e: EmployeeRow, d: EmployeeSodra, issues: SodraIssue[]): Person {
  const name = splitName(e.name, d), code = (e.personalCode || '').trim();
  if (!name) issues.push(error('name', { name: e.name }));
  else if (name.guessed) issues.push(warning('nameGuess', { name: e.name, first: name.firstName, last: name.lastName }));
  if (!code) { if (!d.insuranceNumber) issues.push(error('personalCode', { name: e.name })); }
  else if (!/^\d{11}$/.test(code)) issues.push(error('personalCode', { name: e.name }));
  else if (!personalCodeOk(code)) issues.push(warning('personalCodeCheck', { name: e.name }));
  return { firstName: name?.firstName ?? '', lastName: name?.lastName ?? '', personalCode: code, series: d.insuranceSeries ?? '', number: d.insuranceNumber ?? '' };
}

// Income and contributions of one payroll line at the person's total rate (employee and employer together); null when no single rate applies.
function amounts(line: LineRow, params: PayrollParams, issues: SodraIssue[]): Pick<SamRow, 'income' | 'rate' | 'payment'> | null {
  const result = JSON.parse(line.resultJson) as Payslip, settings = JSON.parse(line.settingsJson) as { pensionAccumulation: boolean; accidentRate: number | null };
  // Above the annual ceiling only the health insurance continues, so one rate no longer describes the whole income.
  if (Math.abs(line.gross - line.sodraBase) > 0.004) { issues.push(warning('ceiling', { name: line.employeeName })); return null; }
  const rate = Math.round((params.vsd + params.psd + (settings.pensionAccumulation ? params.pension : 0) + result.unemploymentRate + result.accidentRate + params.guarantee + params.longTerm) * 100) / 100;
  // The accident insurance rate is set by Sodra for each insurer; an unset one means the registry default was used.
  if (settings.accidentRate === null || settings.accidentRate === undefined) issues.push(warning('accidentDefault', { name: line.employeeName, rate: result.accidentRate.toFixed(2) }));
  const payment = contribution(line.gross, rate), booked = Math.round((line.employeeContributions + line.employerContributions) * 100) / 100;
  // Seven separately rounded contributions can differ from one rounding by up to 3.5 cents.
  if (Math.abs(payment - booked) > 0.045) issues.push(warning('booked', { name: line.employeeName, payment: payment.toFixed(2), booked: booked.toFixed(2) }));
  if (line.gross < params.mma) issues.push(warning('belowMma', { name: line.employeeName }));
  return { income: line.gross, rate, payment };
}

const EMPLOYEE_COLUMNS = 'id, name, personalCode, contractType, startDate, endDate, active, employmentKind';
interface Run { id: number; status: 'DRAFT' | 'POSTED'; params: PayrollParams; provisional: boolean }
function payrollRun(db: Database.Database, companyId: number, year: number, month: number): Run | null {
  const row = db.prepare('SELECT id, status, paramsJson, rulesProvisional FROM PayrollRun WHERE companyId=? AND year=? AND month=?').get(companyId, year, month) as { id: number; status: 'DRAFT' | 'POSTED'; paramsJson: string; rulesProvisional: number } | undefined;
  return row ? { id: row.id, status: row.status, params: JSON.parse(row.paramsJson) as PayrollParams, provisional: row.rulesProvisional === 1 } : null;
}
const LINE_COLUMNS = 'employeeId, employeeName, gross, sodraBase, settingsJson, resultJson, employeeContributions, employerContributions';

// ---------- SAM ----------

export function samDraft(db: Database.Database, companyId: number, year: number, month: number, today: string = todayVilnius()): SamDraft {
  if (!Number.isInteger(year) || !Number.isInteger(month) || year < 2000 || year > 2100 || month < 1 || month > 12) throw new HttpError(400, 'Neteisingi metai arba mėnuo');
  const issues: SodraIssue[] = [], rows: SamDraft['rows'] = [];
  const head = insurer(db, companyId, issues);
  const end = payrollDate(year, month), start = `${end.slice(0, 7)}-01`;
  const run = payrollRun(db, companyId, year, month);
  if (!run) issues.push(error('noRun'));
  else if (run.status !== 'POSTED') issues.push(error('draftRun'));
  else {
    if (run.provisional) issues.push(warning('provisional'));
    const employees = new Map((db.prepare(`SELECT ${EMPLOYEE_COLUMNS} FROM Employee WHERE companyId=?`).all(companyId) as EmployeeRow[]).map(e => [e.id, e]));
    const lines = db.prepare(`SELECT ${LINE_COLUMNS} FROM PayrollRunLine WHERE runId=? AND companyId=? ORDER BY employeeName COLLATE NOCASE, id`).all(run.id, companyId) as LineRow[];
    for (const line of lines) {
      const e = employees.get(line.employeeId);
      if (!e) continue;
      // Work not under an employment contract goes to the SAM3SDP annex (or nowhere); the program does not fill it.
      if (e.employmentKind !== 'EMPLOYMENT') { if (line.gross > 0) issues.push(warning('service', { name: line.employeeName })); continue; }
      // The month a person leaves is reported in the 2-SD notice.
      if (e.endDate && e.endDate <= end) { issues.push(warning(e.endDate >= start ? 'left' : 'paidAfterLeaving', { name: line.employeeName, date: e.endDate })); continue; }
      const sums = amounts(line, run.params, issues);
      if (!sums) continue;
      rows.push({ employeeId: e.id, name: e.name, ...personOf(e, details(db, companyId, e.id), issues), ...sums });
    }
    const inRun = new Set(lines.map(l => l.employeeId));
    for (const e of employees.values()) {
      if (e.employmentKind === 'EMPLOYMENT' && !inRun.has(e.id) && (e.active || e.endDate) && (!e.startDate || e.startDate <= end) && (!e.endDate || e.endDate > end)) issues.push(warning('notInRun', { name: e.name }));
    }
    if (!rows.length) issues.push(error('noRows'));
  }
  const total = (key: 'income' | 'payment') => rows.reduce((s, r) => s + Math.round(r[key] * 100), 0) / 100;
  const file = hasError(issues) ? null : { name: `SAM_${end.slice(0, 7)}.ffdata`, content: buildSamFfdata({ insurer: head, year, month, rows, createdOn: today }) };
  return { year, month, rows, totals: { income: total('income'), payment: total('payment') }, issues, file };
}

// ---------- 1-SD and 2-SD ----------

const shift = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
// 1-SD: at least one working day before the work starts. 2-SD: the working day after the employment ends.
export function startNoticeDue(startDate: string): string {
  let d = shift(startDate, -1);
  while (!isWorkingDay(d)) d = shift(d, -1);
  return d;
}
export const endNoticeDue = (endDate: string) => nextWorkingDay(shift(endDate, 1));

const slug = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'darbuotojas';

function startNotice(db: Database.Database, companyId: number, e: EmployeeRow & { startDate: string }, d: EmployeeSodra, today: string): PersonNotice {
  const issues: SodraIssue[] = [];
  const head = insurer(db, companyId, issues), person = personOf(e, d, issues);
  const contractCode = d.contractCode ?? (e.contractType === 'FIXED' ? '02' : '01');
  if (!d.professionCode) issues.push(error('profession'));
  if (d.contractCode === (e.contractType === 'FIXED' ? '01' : '02')) issues.push(warning('contractMismatch'));
  if (d.foreigner) { if (!d.birthDate) issues.push(error('birthDate')); issues.push(warning('foreigner')); }
  const file = hasError(issues) ? null : {
    name: `1-SD_${slug(e.name)}_${e.startDate}.ffdata`,
    content: build1SdFfdata({ insurer: head, person, startDate: e.startDate, contractCode, professionCode: d.professionCode!, foreigner: d.foreigner === 1, birthDate: d.birthDate ?? '', foreignCode: d.foreignCode ?? '', createdOn: today }),
  };
  return { due: startNoticeDue(e.startDate), issues, file };
}

function endNotice(db: Database.Database, companyId: number, e: EmployeeRow & { endDate: string }, d: EmployeeSodra, today: string): PersonNotice {
  const issues: SodraIssue[] = [];
  const head = insurer(db, companyId, issues), person = personOf(e, d, issues);
  if (!d.endLaw) issues.push(error('ground'));
  if (d.endMonths === null) issues.push(error('months'));
  const run = payrollRun(db, companyId, Number(e.endDate.slice(0, 4)), Number(e.endDate.slice(5, 7)));
  const line = run && db.prepare(`SELECT ${LINE_COLUMNS} FROM PayrollRunLine WHERE runId=? AND employeeId=?`).get(run.id, e.id) as LineRow | undefined;
  let sums: ReturnType<typeof amounts> = null;
  if (!run || !line) issues.push(error('noFinalPay', { month: e.endDate.slice(0, 7) }));
  else {
    if (run.status !== 'POSTED') issues.push(warning('finalPayDraft', { month: e.endDate.slice(0, 7) }));
    if (run.provisional) issues.push(warning('provisional'));
    const own: SodraIssue[] = [];
    sums = amounts(line, run.params, own);
    // The notice is about this person alone, so an unknown rate blocks it.
    issues.push(...own.map(i => i.code === 'ceiling' ? { ...i, level: 'error' as const } : i));
  }
  const file = hasError(issues) || !sums ? null : {
    name: `2-SD_${slug(e.name)}_${e.endDate}.ffdata`,
    content: build2SdFfdata({ insurer: head, row: { ...person, ...sums }, endDate: e.endDate, law: d.endLaw!, lawName: d.endLawName ?? '', article: d.endArticle ?? '', part: d.endPart ?? '', point: d.endPoint ?? '', months: d.endMonths!, createdOn: today }),
  };
  return { due: endNoticeDue(e.endDate), issues, file };
}

// Notices are offered for starts and ends of the last 90 days and of the future; older ones were filed long ago.
const NOTICE_DAYS = 90;
// Employees under employment contracts, the latest start or end first.
export function sodraEmployees(db: Database.Database, companyId: number, today: string = todayVilnius()): SodraEmployee[] {
  const rows = db.prepare(`SELECT ${EMPLOYEE_COLUMNS} FROM Employee WHERE companyId=? AND employmentKind='EMPLOYMENT' ORDER BY MAX(COALESCE(startDate,''),COALESCE(endDate,'')) DESC, name COLLATE NOCASE`).all(companyId) as EmployeeRow[];
  const since = shift(today, -NOTICE_DAYS);
  return rows.map(e => {
    const d = details(db, companyId, e.id), { startDate, endDate } = e;
    return {
      id: e.id, name: e.name, startDate, endDate,
      details: { ...d, contractCode: d.contractCode ?? (e.contractType === 'FIXED' ? '02' : '01') },
      start: startDate && startDate >= since ? startNotice(db, companyId, { ...e, startDate }, d, today) : null,
      end: endDate && endDate >= since ? endNotice(db, companyId, { ...e, endDate }, d, today) : null,
    };
  });
}
