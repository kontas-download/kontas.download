const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-trips-'));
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
const b = require('../src/lib/business-trips.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'UAB Testas', '1', 'EUR', 0, datetime('now'), datetime('now'))").run();
db.prepare("INSERT INTO Employee (id, companyId, name, personalCode, startDate, baseSalary, contractType, applyNpd, pensionAccumulation, active, createdAt, updatedAt) VALUES (1, 1, 'Jonas Jonaitis', '38001010000', '2026-01-01', 0, 'OPEN', 1, 0, 1, datetime('now'), datetime('now'))").run();
for (const [code, name] of [['24451', 'Atskaitingas asmuo Jonas Jonaitis'], ['6305', 'Komandiruočių sąnaudos'], ['6118', 'Kitos veiklos sąnaudos'], ['2710', 'Pinigai banko sąskaitose'], ['4430', 'Skolos tiekėjams']])
  db.prepare('INSERT INTO ChartOfAccount(code,name) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM ChartOfAccount WHERE code=?)').run(code, name, code);
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
const entries = id => db.prepare("SELECT debitAccount, creditAccount, amount, date FROM GeneralEntry WHERE companyId=1 AND sourceType='TRIP' AND docNumber=?").all(b.tripDoc(id));

test('per diems: calendar days, short days at 20 %, no per diem for a one-day trip in Lithuania from 2026-10-01', () => {
  assert.deepEqual(b.perDiemProposal({ country: 'DE', dateFrom: '2026-11-02', dateTo: '2026-11-05', dailyRate: 50, shortDays: 1 }), { days: 4, shortDays: 1, perDiem: 160, domesticOneDay: false, shortShare: 20 });
  assert.equal(b.perDiemProposal({ country: 'LT', dateFrom: '2026-11-02', dateTo: '2026-11-02', dailyRate: 30, shortDays: 0 }).perDiem, 0);
  assert.equal(b.perDiemProposal({ country: 'LT', dateFrom: '2026-09-15', dateTo: '2026-09-15', dailyRate: 30, shortDays: 0 }).perDiem, 30, 'before October 2026 the one-day rule did not apply');
  assert.equal(b.perDiemProposal({ country: 'PL', dateFrom: '2026-11-02', dateTo: '2026-11-02', dailyRate: 40, shortDays: 2 }).shortDays, 1, 'a one-day trip has at most one short day');
});

test('a trip: employee and person account found, a manual amount wins, wrong input refused', () => {
  const id = b.saveTrip(db, 1, { employeeId: 1, country: 'de', destination: 'Berlynas', orderNo: 'K-1', dateFrom: '2026-11-02', dateTo: '2026-11-05', dailyRate: '50,00', shortDays: 1 });
  const t = db.prepare('SELECT * FROM BusinessTrip WHERE id=?').get(id);
  assert.equal(t.personName, 'Jonas Jonaitis'); assert.equal(t.country, 'DE'); assert.equal(t.personAccount, '24451'); assert.equal(t.perDiem, 160);
  b.saveTrip(db, 1, { id, employeeId: 1, country: 'DE', dateFrom: '2026-11-02', dateTo: '2026-11-05', dailyRate: 50, shortDays: 1, perDiem: '150' });
  assert.equal(db.prepare('SELECT perDiem, perDiemManual FROM BusinessTrip WHERE id=?').get(id).perDiem, 150);
  b.saveTrip(db, 1, { id, employeeId: 1, country: 'DE', destination: 'Berlynas', orderNo: 'K-1', dateFrom: '2026-11-02', dateTo: '2026-11-05', dailyRate: 50, shortDays: 1 });
  assert.equal(refusal(() => b.saveTrip(db, 1, { personName: 'X', country: 'DE', dateFrom: '2026-11-05', dateTo: '2026-11-02' })).status, 400);
  assert.equal(refusal(() => b.saveTrip(db, 1, { country: 'DE', dateFrom: '2026-11-02', dateTo: '2026-11-02' })).status, 400, 'no person');
  assert.equal(refusal(() => b.saveTrip(db, 1, { personName: 'X', country: 'Vokietija', dateFrom: '2026-11-02', dateTo: '2026-11-02' })).status, 400);
  assert.equal(refusal(() => b.saveTrip(db, 1, { personName: 'X', country: 'DE', dateFrom: '2026-11-02', dateTo: '2026-11-02', personAccount: '6118' })).status, 400);
  assert.equal(b.listTrips(db, 1, 2026).length, 1);
});

test('advance report: linked advance, own expenses and per diems give the balance; company-paid costs stay apart', () => {
  const id = b.listTrips(db, 1, 2026)[0].id;
  const bank = Number(db.prepare("INSERT INTO BankTransaction(companyId,date,clientName,sum,notes,counterAccount) VALUES(1,'2026-10-30','Jonas Jonaitis',-300,'Avansas komandiruotei','24451')").run().lastInsertRowid);
  const hotel = Number(db.prepare("INSERT INTO Purchase(companyId,series,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat,debitAccount,paidBy,paidByName,personAccount) VALUES(1,'H','1','2026-11-03','Hotel GmbH',100,21,121,'6118','PERSON','Jonas Jonaitis','24451')").run().lastInsertRowid);
  const flight = Number(db.prepare("INSERT INTO Purchase(companyId,series,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat,debitAccount,paidBy) VALUES(1,'F','1','2026-11-01','Airline',80,0,80,'6118','COMPANY')").run().lastInsertRowid);
  db.prepare("INSERT INTO Purchase(companyId,series,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat,debitAccount,paidBy,paidByName) VALUES(1,'X','1','2026-11-03','Kita',10,0,10,'6118','PERSON','Petras Petraitis')").run();
  let r = b.tripReport(db, 1, id);
  assert.deepEqual(r.candidates.bank.map(x => x.id), [bank]);
  assert.deepEqual(r.candidates.purchases.map(x => x.id), [hotel], 'only what this person paid is suggested');
  b.linkTripDocument(db, 1, { tripId: id, sourceType: 'BANK', sourceId: bank });
  b.linkTripDocument(db, 1, { tripId: id, sourceType: 'PURCHASE', sourceId: hotel });
  r = b.linkTripDocument(db, 1, { tripId: id, sourceType: 'PURCHASE', sourceId: flight });
  assert.equal(r.advances, 300); assert.equal(r.expenses, 121); assert.equal(r.companyPaid, 80); assert.equal(r.perDiem, 160);
  assert.equal(r.balance, 19, '300 - 121 - 160: the person returns 19');
  assert.deepEqual(r.warnings, []);
  const other = b.saveTrip(db, 1, { personName: 'Jonas Jonaitis', country: 'LV', dateFrom: '2026-11-10', dateTo: '2026-11-11', dailyRate: 40 });
  assert.equal(refusal(() => b.linkTripDocument(db, 1, { tripId: other, sourceType: 'PURCHASE', sourceId: hotel })).status, 409, 'a document belongs to one trip');
  r = b.linkTripDocument(db, 1, { tripId: id, sourceType: 'PURCHASE', sourceId: flight, linked: false });
  assert.equal(r.companyPaid, 0);
  db.prepare('DELETE FROM Purchase WHERE id=?').run(hotel);
  assert.equal(b.tripReport(db, 1, id).expenses, 0, 'a deleted purchase leaves the trip');
  b.deleteTrip(db, 1, other);
});

test('posting: D expense / K person account on the report date, edits refused until undone, lock respected', () => {
  const id = b.listTrips(db, 1, 2026)[0].id;
  assert.equal(refusal(() => b.postTripReport(db, 1, { id, reportDate: '2026-11-06', expenseAccount: '2710' })).status, 400, 'not an expense account');
  assert.equal(refusal(() => b.postTripReport(db, 1, { id, reportDate: '2026-10-01', expenseAccount: '6305' })).status, 400, 'before the trip');
  const r = b.postTripReport(db, 1, { id, reportDate: '2026-11-06', expenseAccount: '6305' });
  assert.deepEqual(entries(id), [{ debitAccount: '6305', creditAccount: '24451', amount: 160, date: '2026-11-06' }]);
  assert.equal(r.posted.amount, 160); assert.equal(b.listTrips(db, 1, 2026)[0].posted, true);
  assert.equal(refusal(() => b.postTripReport(db, 1, { id, reportDate: '2026-11-06', expenseAccount: '6305' })).status, 409);
  assert.equal(refusal(() => b.saveTrip(db, 1, { id, employeeId: 1, country: 'DE', dateFrom: '2026-11-02', dateTo: '2026-11-05', dailyRate: 60 })).status, 409);
  assert.equal(refusal(() => b.deleteTrip(db, 1, id)).status, 409);
  db.prepare("INSERT INTO AccountingLock(companyId, lockedThrough) VALUES(1,'2026-11-30')").run();
  assert.equal(refusal(() => b.cancelTripReport(db, 1, id)).status, 409);
  db.prepare('DELETE FROM AccountingLock WHERE companyId=1').run();
  b.cancelTripReport(db, 1, id);
  assert.deepEqual(entries(id), []);
  assert.equal(refusal(() => b.cancelTripReport(db, 1, id)).status, 404);
  const zero = b.saveTrip(db, 1, { personName: 'Jonas Jonaitis', country: 'LT', dateFrom: '2026-11-20', dateTo: '2026-11-20', dailyRate: 30 });
  assert.equal(refusal(() => b.postTripReport(db, 1, { id: zero, reportDate: '2026-11-20', expenseAccount: '6305' })).status, 409, 'nothing to post');
});
