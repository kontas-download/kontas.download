const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-vacation-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
fixture.close();

const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: () => undefined }) };
  if (name === 'next/navigation')
    return {
      redirect: url => {
        throw new Error('redirect:' + url);
      },
    };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    filename,
  );

const { getDb } = require('../src/lib/db.ts');
const v = require('../src/lib/vacations.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'MB Testas', '1', 'EUR', 0, datetime('now'), datetime('now'))").run();
const emp = (id, name, code, start, extra = '') => db.prepare(`INSERT INTO Employee (id, companyId, name, personalCode, startDate, baseSalary, contractType, applyNpd, pensionAccumulation, active, createdAt, updatedAt) VALUES (?, 1, ?, ?, ?, 0, 'OPEN', 1, 0, 1, datetime('now'), datetime('now'))`).run(id, name, code, start);
emp(1, 'Jonas', '38001010000', '2026-01-01');
emp(2, 'Ona', '48001010000', '2020-05-01');
// Imported payroll: Jonas earns 2000 a month in October, November and December 2026.
for (const month of [9, 10, 11, 12]) {
  const pid = Number(db.prepare("INSERT INTO Payroll (companyId, year, month, sumWithVat, createdAt) VALUES (1, 2026, ?, 0, datetime('now'))").run(month).lastInsertRowid);
  db.prepare("INSERT INTO PayrollEmployee (payrollId, employeeName, employeeCode, grossSalary, netSalary) VALUES (?, 'Jonas', '38001010000', 2000, 0)").run(pid);
}
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };

test('working days skip weekends and Lithuanian holidays', () => {
  assert.equal(v.workingDaysBetween('2026-12-21', '2026-12-31'), 7, '24 and 25 December are holidays, 26-27 a weekend');
  assert.equal(v.workingDaysBetween('2026-11-01', '2026-11-30'), 20, '1 and 2 November are holidays');
});

test('average daily earnings: three previous months over their working days', () => {
  const a = v.dailyAverage(db, 1, { id: 1, name: 'Jonas', personalCode: '38001010000' }, 2027, 1);
  assert.deepEqual(a.months.map(m => [m.month, m.gross, m.workDays]), [[10, 2000, 22], [11, 2000, 20], [12, 2000, 21]]);
  assert.equal(a.gross, 6000); assert.equal(a.workDays, 63); assert.equal(a.daily, 95.2381);
  assert.equal(v.dailyAverage(db, 1, { id: 2, name: 'Ona', personalCode: '48001010000' }, 2027, 1).daily, null, 'no earnings: no average');
});

test('a leave: working days, pay from the average, overlap refused, unpaid leave has no pay', () => {
  const p = v.vacationProposal(db, 1, { employeeId: 1, dateFrom: '2027-01-04', dateTo: '2027-01-08' });
  assert.equal(p.workDays, 5); assert.equal(p.pay, 476.19);
  const id = v.addVacation(db, 1, { employeeId: 1, dateFrom: '2027-01-04', dateTo: '2027-01-08' });
  assert.equal(db.prepare('SELECT pay FROM EmployeeVacation WHERE id=?').get(id).pay, 476.19);
  assert.equal(refusal(() => v.addVacation(db, 1, { employeeId: 1, dateFrom: '2027-01-08', dateTo: '2027-01-09' })).status, 409);
  const unpaid = v.addVacation(db, 1, { employeeId: 1, dateFrom: '2027-02-01', dateTo: '2027-02-02', kind: 'UNPAID' });
  assert.equal(db.prepare('SELECT pay FROM EmployeeVacation WHERE id=?').get(unpaid).pay, null);
  assert.equal(refusal(() => v.vacationProposal(db, 1, { employeeId: 1, dateFrom: '2027-01-08', dateTo: '2027-01-04' })).status, 400);
  assert.equal(refusal(() => v.vacationProposal(db, 1, { employeeId: 99, dateFrom: '2027-01-04', dateTo: '2027-01-04' })).status, 404);
  v.deleteVacation(db, 1, unpaid);
});

test('unused days: from the start of employment, or from an opening balance; annual leave taken is subtracted', () => {
  const list = () => Object.fromEntries(v.listVacationEmployees(db, 1, '2027-01-31').map(e => [e.name, e]));
  assert.equal(list().Jonas.accrued, 21.7, '20 days × 396 / 365');
  assert.equal(list().Jonas.taken, 5); assert.equal(list().Jonas.unused, 16.7);
  assert.equal(list().Ona.unused, 135.18, 'from 2020-05-01 with no balance: 20 × 2467 / 365');
  v.saveVacationSettings(db, 1, 2, { vacationDaysPerYear: 25, vacationBalanceDays: 10, vacationBalanceDate: '2026-12-31' });
  assert.equal(list().Ona.unused, 12.12, '10 + 25 × 31 / 365');
  assert.equal(refusal(() => v.saveVacationSettings(db, 1, 2, { vacationDaysPerYear: -1 })).status, 400);
});

test('reserve: unused days × average × (1 + employer rate); posting the difference to 4485, then only the change; cancel', () => {
  const p = v.reserveProposal(db, 1, '2026-12-31');
  const jonas = p.lines.find(l => l.name === 'Jonas');
  assert.equal(jonas.unused, 20); assert.equal(jonas.daily, 95.2381);
  assert.ok(jonas.rate > 1 && jonas.rate < 5, 'employer rate in percent');
  assert.equal(jonas.base, 1904.76);
  assert.equal(jonas.reserve, Math.round(1904.76 * (1 + jonas.rate / 100) * 100) / 100);
  assert.equal(p.lines.find(l => l.name === 'Ona').missing, 'earnings');
  assert.equal(p.incomplete, true, 'Ona has unused days but no pay');
  assert.equal(refusal(() => v.postReserve(db, 1, '2026-12-31')).status, 409);
  assert.equal(v.employerRate({ contractType: 'OPEN', accidentRate: null }, '2025-12-31'), null, 'no payroll rates in the registry before 2026');
  for (const month of [10, 11, 12]) {
    const pid = db.prepare('SELECT id FROM Payroll WHERE year=2026 AND month=?').get(month).id;
    db.prepare("INSERT INTO PayrollEmployee (payrollId, employeeName, employeeCode, grossSalary, netSalary) VALUES (?, 'Ona', '48001010000', 1500, 0)").run(pid);
  }
  const full = v.reserveProposal(db, 1, '2026-12-31');
  assert.equal(full.incomplete, false);
  assert.equal(full.balance, 0); assert.equal(full.difference, full.total);
  v.postReserve(db, 1, '2026-12-31');
  const e = db.prepare("SELECT debitAccount d, creditAccount c, amount FROM GeneralEntry WHERE sourceType='VACATION_RESERVE'").all();
  assert.deepEqual(e.map(x => [x.d, x.c, x.amount]), [['6304', '4485', full.total]]);
  assert.ok(db.prepare("SELECT 1 FROM ChartOfAccount WHERE code='4485'").get());
  assert.equal(v.reserveProposal(db, 1, '2026-12-31').posted, full.total);
  assert.equal(refusal(() => v.postReserve(db, 1, '2026-12-31')).status, 409);
  // A month later after Jonas took leave: the reserve shrinks and only the decrease is posted.
  const later = v.reserveProposal(db, 1, '2027-01-31');
  assert.equal(later.balance, full.total);
  v.postReserve(db, 1, '2027-01-31');
  const dec = db.prepare("SELECT debitAccount d, creditAccount c, amount FROM GeneralEntry WHERE sourceType='VACATION_RESERVE' AND date='2027-01-31'").get();
  assert.equal(dec.d, later.difference < 0 ? '4485' : '6304');
  assert.equal(dec.amount, Math.abs(later.difference));
  v.cancelReserve(db, 1, '2027-01-31');
  assert.equal(refusal(() => v.cancelReserve(db, 1, '2027-01-31')).status, 404);
});
