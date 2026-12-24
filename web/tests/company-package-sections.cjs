const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-package-'));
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
const { exportCompany, importCompanyPackage, packageChecksum, TABLES } = require('../src/lib/company-package.ts');
const { createInvoice } = require('../src/lib/sales.ts');
const { createDebitNote } = require('../src/lib/debit-notes.ts');
const { saveOffer, convertOffer, invoiceFromOffer } = require('../src/lib/sales-offers.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
const now = "datetime('now')";
db.prepare(`INSERT INTO Company (id,name,code,currencyCode,isDefault,createdAt,updatedAt) VALUES (1,'UAB Šaltinis','300000001','EUR',0,${now},${now})`).run();
db.prepare("UPDATE Company SET taxMode='NON_VAT', isVatPayer=0 WHERE id=1").run();
// Rows of another company first, so that the ids of the copy cannot coincide with the source by chance.
db.prepare(`INSERT INTO Client(id,companyId,name,code,createdAt,updatedAt) VALUES(50,1,'UAB Klientas','300111222',${now},${now})`).run();
db.prepare(`INSERT INTO Employee(id,companyId,name,vacationDaysPerYear,vacationBalanceDays,vacationBalanceDate) VALUES(70,1,'Jonas Jonaitis',25,7.5,'2026-01-01')`).run();
const lines = [{ itemName: 'Paslauga', quantity: 1, price: 100, vatRate: 0 }];
const sale = createInvoice(1, { series: 'SF', number: '1', saleDate: '2026-11-10', statusName: 'Neapmokėta', clientId: 50, clientName: 'UAB Klientas', items: lines }).saleId;
createDebitNote(db, 1, sale, { number: '', saleDate: '2026-11-20', reason: 'r', items: [{ itemName: 'Skirtumas', quantity: 1, price: 5, vatRate: 0 }] });
db.prepare(`INSERT INTO Purchase(id,companyId,series,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat,currencyCode,createdAt) VALUES(80,1,'','P1','2026-11-05','Hotel',90,0,90,'EUR',${now})`).run();
db.prepare("INSERT INTO PurchaseForeignAmount(purchaseId,companyId,currency,rate,rateDate,rateSource,net,vat,gross) VALUES(80,1,'USD',1.1,'2026-11-05','ECB',99,0,99)").run();
db.prepare("INSERT INTO BankTransaction(id,companyId,date,clientName,sum,counterAccount) VALUES(90,1,'2026-11-04','Jonas Jonaitis',-200,'24450')").run();
const entry = db.prepare(`INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,description,sourceType,createdAt,updatedAt) VALUES(1,'2026-11-30','R1','6304','2710',12,'x','MANUAL',${now},${now})`).run().lastInsertRowid;
db.prepare("INSERT INTO CostObject(id,companyId,code,name,kind) VALUES(30,1,'A1','Projektas','PROJECT')").run();
for (const [type, id] of [['SALE', sale], ['PURCHASE', 80], ['BANK', 90], ['ENTRY', entry]]) db.prepare('INSERT INTO CostAssignment(companyId,sourceType,sourceId,costObjectId) VALUES(1,?,?,30)').run(type, id);
db.prepare("INSERT INTO EmployeeVacation(companyId,employeeId,dateFrom,dateTo,workDays,pay) VALUES(1,70,'2026-07-01','2026-07-10',8,400)").run();
db.prepare("INSERT INTO BusinessTrip(id,companyId,employeeId,personName,personAccount,country,dateFrom,dateTo,dailyRate,perDiem,expenseAccount,reportDate) VALUES(40,1,70,'Jonas Jonaitis','24450','DE','2026-11-05','2026-11-07',50,150,'63004','2026-11-09')").run();
for (const [type, id] of [['PURCHASE', 80], ['BANK', 90]]) db.prepare('INSERT INTO BusinessTripLink(companyId,tripId,sourceType,sourceId) VALUES(1,40,?,?)').run(type, id);
db.prepare(`INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,description,sourceType,createdAt,updatedAt) VALUES(1,'2026-11-09','KOMANDIRUOTE-40','63004','24450',150,'Dienpinigiai','TRIP',${now},${now})`).run();
const offer = saveOffer(db, 1, { kind: 'QUOTE', date: '2026-11-01', clientId: 50, clientName: 'UAB Klientas', items: lines });
const quoteId = typeof offer === 'number' ? offer : offer.id;
const converted = convertOffer(db, 1, quoteId, 'PROFORMA', '2026-11-02');
invoiceFromOffer(db, 1, typeof converted === 'number' ? converted : converted.id, { saleDate: '2026-11-12' });
db.prepare("INSERT INTO SalesOfferDelivery(companyId,offerId,requestId,recipient,status,createdAt) VALUES(1,?,'req-1','a@example.lt','sent',1)").run(quoteId);

test('cost objects, leave, trips, offers and foreign amounts travel with the company and point at the copied records', () => {
  const pkg = JSON.parse(JSON.stringify(exportCompany(db, 1)));
  const r = importCompanyPackage(db, pkg, { commit: true, name: 'Kopija', allowDuplicateCode: true });
  assert.deepEqual(r.problems, []); assert.equal(r.committed, true);
  const c = r.companyId, one = (sql, ...a) => db.prepare(sql).get(...a);
  for (const key of ['purchaseForeignAmounts', 'costObjects', 'costAssignments', 'employeeVacations', 'businessTrips', 'businessTripLinks', 'salesOffers', 'salesOfferItems', 'salesOfferDeliveries']) {
    const spec = TABLES[key], n = id => one(`SELECT COUNT(*) n FROM ${spec.table} WHERE ${spec.where}`, id).n;
    assert.ok(n(1) > 0, key + ' has a source row'); assert.equal(n(c), n(1), key);
  }
  const e = one('SELECT * FROM Employee WHERE companyId=?', c);
  assert.deepEqual([e.vacationDaysPerYear, e.vacationBalanceDays, e.vacationBalanceDate], [25, 7.5, '2026-01-01']);
  assert.equal(one('SELECT employeeId x FROM EmployeeVacation WHERE companyId=?', c).x, e.id);
  const owner = { SALE: 'Sale', PURCHASE: 'Purchase', BANK: 'BankTransaction', ENTRY: 'GeneralEntry' };
  for (const table of ['CostAssignment', 'BusinessTripLink']) for (const a of db.prepare(`SELECT sourceType, sourceId FROM ${table} WHERE companyId=?`).all(c)) assert.equal(one(`SELECT companyId x FROM ${owner[a.sourceType]} WHERE id=?`, a.sourceId).x, c, table + ' ' + a.sourceType);
  const trip = one('SELECT * FROM BusinessTrip WHERE companyId=?', c);
  assert.equal(trip.employeeId, e.id);
  assert.equal(one("SELECT amount x FROM GeneralEntry WHERE companyId=? AND docNumber=?", c, 'KOMANDIRUOTE-' + trip.id).x, 150, 'the posted report is still recognised');
  const proforma = one("SELECT * FROM SalesOffer WHERE companyId=? AND kind='PROFORMA'", c);
  assert.equal(one('SELECT kind x FROM SalesOffer WHERE id=? AND companyId=?', proforma.sourceOfferId, c).x, 'QUOTE');
  assert.equal(one('SELECT companyId x FROM Sale WHERE id=?', proforma.saleId).x, c); assert.equal(proforma.status, 'INVOICED');
});

test('a package made before these sections existed still imports; a broken link is refused', () => {
  const old = JSON.parse(JSON.stringify(exportCompany(db, 1)));
  for (const key of ['purchaseForeignAmounts', 'costObjects', 'costAssignments', 'employeeVacations', 'businessTrips', 'businessTripLinks', 'salesOffers', 'salesOfferItems', 'salesOfferDeliveries']) delete old.data[key];
  for (const e of old.data.employees) for (const k of ['vacationDaysPerYear', 'vacationBalanceDays', 'vacationBalanceDate']) delete e[k];
  old.checksum = packageChecksum(old.data);
  assert.deepEqual(importCompanyPackage(db, old, { commit: false, name: 'Sena', allowDuplicateCode: true }).problems, []);
  const bad = JSON.parse(JSON.stringify(exportCompany(db, 1)));
  bad.data.costAssignments[0].sourceId = 999999; bad.checksum = packageChecksum(bad.data);
  assert.ok(importCompanyPackage(db, bad, { commit: false, name: 'Bloga', allowDuplicateCode: true }).problems.some(p => p.params?.table === 'costAssignments'));
});

// A new table with company data must be either in the package or named here with the reason, so that nothing is lost silently.
test('every company table is in the package or deliberately left out', () => {
  const LEFT_OUT = new Set(['CompanyMailSettings', 'CompanyApiCredential', 'ImasCertificate', 'BankApiSettings', 'BankApiAuthState', 'BankApiSession', 'BankApiAccount', 'CompanyDocumentInbox', 'CompanyRecognitionSettings', // secrets and connections
    'FilingAttempt', 'IsafTransfer', 'ApprovalRoute', 'ApprovalStep', 'PurchaseApproval', 'InvoiceArchive', 'PurchaseSource', 'DocumentInboxMessage', 'DocumentInboxClaim', 'RecognitionUsage', 'AutomationRun', 'AutomationSent', // evidence and technical logs of the source
    'CompanyLogo', 'SupplierDocumentRule', // set up again in the copy
    'AccountingLock', 'BankRuleSeed']); // handled separately
  const tables = db.prepare("SELECT m.name FROM sqlite_master m WHERE m.type='table' AND EXISTS(SELECT 1 FROM pragma_table_info(m.name) WHERE name='companyId')").all().map(r => r.name);
  const inPackage = new Set(Object.values(TABLES).map(t => t.table));
  assert.deepEqual(tables.filter(t => !inPackage.has(t) && !LEFT_OUT.has(t)), []);
});
