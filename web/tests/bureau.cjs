const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-bureau-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
for (const id of [1, 2]) fixture.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (?, ?, ?, 'EUR', 0, datetime('now'), datetime('now'))").run(id, 'Company ' + id, '30000000' + id);
fixture.close();
const jar = new Map([['active_company_id', '1']]);
const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: key => jar.has(key) ? { value: jar.get(key) } : undefined }) };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { getDb } = require('../src/lib/db.ts');
const { bureauOverview, openMonths } = require('../src/lib/bureau.ts');
const a = require('../src/lib/approvals/index.ts');



const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });

const TODAY = '2026-12-24';
db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(1,'u1@example.test','Ona','x','admin',datetime('now'))").run();
db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(2,'u2@example.test','Petras','x','accountant',datetime('now'))").run();
const row = (id, user = 1) => bureauOverview(db, user, TODAY).find(r => r.id === id).figures;

test('finished months after the lock', () => {
  assert.equal(openMonths(null, TODAY), null);
  assert.equal(openMonths('2026-11-30', TODAY), 0); assert.equal(openMonths('2026-10-31', TODAY), 1); assert.equal(openMonths('2025-12-31', TODAY), 11);
  assert.equal(openMonths('2026-11-15', TODAY), 1, 'a month locked half way is still open'); assert.equal(openMonths('2027-01-31', TODAY), 0);
});

test('an empty company has nothing to do', () => {
  assert.deepEqual(row(2), { deadlines: [], documents: 0, payments: 0, paymentsSum: 0, bankThrough: null, approvals: 0, approvalsMine: 0, overdueInvoices: 0, overdueSum: 0, lockedThrough: null, openMonths: null, openYear: null });
});

test('each figure belongs to its company', () => {
  db.prepare("INSERT INTO CompanyObligation(companyId,code,enabled) VALUES(2,'PLN204',1),(2,'GPM313',1)").run();
  db.prepare("INSERT INTO Payroll(companyId,year,month) VALUES(2,2026,10),(2,2026,11)").run();
  assert.deepEqual(row(2).deadlines.map(d => [d.code, d.periodEnd, d.due, d.overdue]), [['GPM313', '2026-10-31', '2026-11-15', true], ['GPM313', '2026-11-30', '2026-12-15', true], ['GPM313', '2026-12-31', '2027-01-15', false]]);
  assert.equal(bureauOverview(db, 1, TODAY)[0].id, 2, 'the earliest deadline comes first');
  db.prepare("INSERT INTO ObligationDone(companyId,code,periodEnd,doneAt) VALUES(2,'GPM313','2026-10-31',1)").run(); assert.equal(row(2).deadlines.length, 2);
  db.prepare("INSERT INTO BankTransaction(companyId,date,sum) VALUES(2,'2026-12-01',100.10),(2,'2026-12-20',-50.20),(1,'2026-12-22',7)").run();
  db.prepare("INSERT INTO BankTransaction(companyId,date,sum,counterAccount) VALUES(2,'2026-12-21',-3,'6803')").run();
  assert.deepEqual([row(2).payments, row(2).paymentsSum, row(2).bankThrough], [2, 150.3, '2026-12-21'], 'a bank fee booked to an account needs no invoice');
  const doc = db.prepare("INSERT INTO PurchaseDocument(companyId,fileName,mimeType,size,sha256,storagePath,status) VALUES(2,'a.pdf','application/pdf',1,?,'x',?)");
  doc.run('1', 'NEW'); doc.run('2', 'EXTRACTED'); doc.run('3', 'REJECTED'); assert.equal(row(2).documents, 2);
  const sale = db.prepare("INSERT INTO Sale(companyId,series,number,saleDate,payUntil,sumWithoutVat,vat,sumWithVat,createdAt) VALUES(2,'S',?,'2025-11-01',?,10,0,10,datetime('now'))");
  sale.run('1', '2026-12-23'); sale.run('2', TODAY); assert.deepEqual([row(2).overdueInvoices, row(2).overdueSum], [1, 10]);
  a.saveApprovalRoute(db, 2, 1, [{ userId: 2 }]); db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,sumWithVat,createdAt) VALUES(2,'P1','2026-12-11',700,datetime('now'))").run();
  assert.deepEqual([row(2).approvals, row(2).approvalsMine, row(2, 2).approvalsMine], [1, 0, 1]);
  assert.equal(row(2).openYear, 2025, 'the income of 2025 is not closed');
  db.prepare("INSERT INTO AccountingLock VALUES(2,'2026-09-30','')").run(); assert.deepEqual([row(2).lockedThrough, row(2).openMonths], ['2026-09-30', 2]);
  assert.deepEqual([row(1).documents, row(1).payments, row(1).overdueInvoices, row(1).approvals, row(1).openYear], [0, 1, 0, 0, null]);
});
