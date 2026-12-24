const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-debit-'));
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
const d = require('../src/lib/debit-notes.ts');
const { createInvoice } = require('../src/lib/sales.ts');
const { loadTaxDocuments } = require('../src/lib/tax-documents.ts');
const { buildIsaf } = require('../src/lib/isaf.ts');
const { invoiceDocument } = require('../src/lib/invoice-document.ts');
const { invoiceDefinition } = require('../src/lib/invoice-pdf.ts');
const { openDocuments } = require('../src/lib/payments.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, vatCode, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'UAB Pardavėjas', '300000001', 'LT100000000001', 'EUR', 0, datetime('now'), datetime('now'))").run();
db.prepare("UPDATE Company SET taxMode='STANDARD_VAT', isVatPayer=1 WHERE id=1").run();
db.prepare("INSERT INTO Client(id,companyId,name,code,vatCode,isVatPayer,createdAt,updatedAt) VALUES(1,1,'UAB Klientas','300111222','LT100000000011',1,datetime('now'),datetime('now'))").run();
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
const { saleId: original } = createInvoice(1, { series: 'SF', number: '000001', saleDate: '2026-11-10', payUntil: '2026-11-24', statusName: 'Neapmokėta', clientId: 1, clientName: 'UAB Klientas', clientCode: '300111222', clientVatCode: 'LT100000000011', items: [{ itemName: 'Paslauga', quantity: 1, price: 100, vatRate: 21 }] });
const body = over => ({ number: '', saleDate: '2026-11-20', reason: 'Kainos patikslinimas', items: [{ itemName: 'Kainos skirtumas', quantity: 1, price: 20, vatRate: 21 }], ...over });
let debit;

test('a debit note: positive amounts linked to the original, numbered in DS, posted like a sale, refusals', () => {
  debit = d.createDebitNote(db, 1, original, body()).saleId;
  const s = db.prepare('SELECT * FROM Sale WHERE id=?').get(debit);
  assert.deepEqual([s.series, s.number, s.sumWithoutVat, s.vat, s.sumWithVat, s.originalSaleId, s.docType], ['DS', '000001', 20, 4.2, 24.2, original, 'SF']);
  assert.equal(d.isDebitNote(s), true);
  assert.equal(db.prepare(`SELECT ${d.saleKindSql()} k FROM Sale WHERE id=?`).get(debit).k, 'DS');
  assert.ok(db.prepare("SELECT COUNT(*) n FROM GeneralEntry WHERE sourceType='SALE' AND sourceId=?").get(debit).n > 0);
  assert.equal(refusal(() => d.createDebitNote(db, 1, debit, body())).status, 400, 'a debit note is not corrected again');
  assert.equal(refusal(() => d.createDebitNote(db, 1, original, body({ reason: '' }))).status, 400);
  assert.equal(refusal(() => d.createDebitNote(db, 1, original, body({ saleDate: '2026-11-01' }))).status, 400, 'before the original');
  assert.equal(refusal(() => d.createDebitNote(db, 1, original, body({ items: [{ itemName: 'x', quantity: 1, price: 5, vatRate: 9 }] }))).status, 400, 'a rate the original does not have');
  assert.equal(refusal(() => d.createDebitNote(db, 1, 999, body())).status, 404);
});

test('the amount due of the original includes the debit note; the debit note itself is not paid', () => {
  const open = openDocuments(db, 1).filter(x => x.kind === 'SALE');
  assert.deepEqual(open.map(x => [x.id, x.due]), [ [original, 145.2] ]);
  db.prepare("INSERT INTO BankTransaction(id,companyId,date,clientName,sum) VALUES(1,1,'2026-11-25','UAB Klientas',145.2)").run();
  assert.throws(() => db.prepare('INSERT INTO PaymentAllocation(companyId,bankTransactionId,saleId,amount,createdAt) VALUES(1,1,?,24.2,datetime(\'now\'))').run(debit), /Debit notes are paid through the original/);
  db.prepare('INSERT INTO PaymentAllocation(companyId,bankTransactionId,saleId,amount,createdAt) VALUES(1,1,?,145.2,datetime(\'now\'))').run(original);
  assert.equal(openDocuments(db, 1).filter(x => x.kind === 'SALE').length, 0, 'original + debit note paid in full');
});

test('i.SAF reports the debit note as DS with a reference to the original; the PDF title says DEBETINĖ', () => {
  const docs = loadTaxDocuments(db, 1, '2026-11-01', '2026-11-30');
  const ds = docs.sales.find(x => x.id === debit);
  assert.equal(ds.docType, 'DS'); assert.deepEqual(ds.original, { number: 'SF 000001', date: '2026-11-10' });
  const r = buildIsaf({ company: { name: 'UAB Pardavėjas', code: '300000001', vatCode: 'LT100000000001' }, period: { start: '2026-11-01', end: '2026-11-30' }, sales: docs.sales, purchases: [], software: { company: 'x', name: 'x', version: '1' }, now: new Date('2026-12-01T00:00:00Z') });
  assert.deepEqual(r.issues, []);
  assert.match(r.xml, /<InvoiceNo>DS 000001<\/InvoiceNo>.*?<InvoiceType>DS<\/InvoiceType><SpecialTaxation><\/SpecialTaxation><References><Reference><ReferenceNo>SF 000001<\/ReferenceNo><ReferenceDate>2026-11-10<\/ReferenceDate>/);
  assert.match(r.xml, /<InvoiceNo>SF 000001<\/InvoiceNo>.*?<InvoiceType>SF<\/InvoiceType>/);
  const doc = invoiceDocument(debit, 1, 'lt');
  assert.equal(doc.correction.kind, 'DS');
  const flat = JSON.stringify(invoiceDefinition(doc).content);
  assert.match(flat, /DEBETINĖ PVM SĄSKAITA FAKTŪRA/); assert.match(flat, /Koreguojama sąskaita: SF 000001 \(2026-11-10\)/);
});

test('a credit note after a debit note may credit up to the raised total; the original keeps its corrections', () => {
  const credit = require('../src/lib/credit-rules.ts');
  assert.doesNotThrow(() => credit.assertQuantitiesWithinOriginal(db, 1, 'SALE', original, [{ itemName: 'Paslauga', quantity: 1, price: 100, vatRate: 21 }]));
  assert.throws(() => db.prepare('DELETE FROM Sale WHERE id=?').run(original), /credit notes/);
});

test("a debit note to an invoice taken over as paid is owed on its own; the payments of both are told apart by date", () => {
  const { suggestMatches, allocatePayment, overpaidDocuments } = require("../src/lib/payments.ts");
  const old = createInvoice(1, { series: "SF", number: "000777", saleDate: "2026-02-10", payUntil: "2026-02-24", statusName: "Apmokėta", clientId: 1, clientName: "UAB Klientas", clientCode: "300111222", clientVatCode: "LT100000000011", items: [{ itemName: "Paslauga", quantity: 1, price: 100, vatRate: 21 }] }).saleId;
  db.prepare("UPDATE Sale SET createdAt='2020-01-01 00:00:00', statusName='Apmokėta' WHERE id=?").run(old);
  const mine = () => openDocuments(db, 1).filter(x => x.kind === "SALE" && x.id === old).map(x => [x.due, x.paid, x.balance]);
  assert.deepEqual(mine(), [], "taken over as paid");
  d.createDebitNote(db, 1, old, body({ items: [{ itemName: "Kainos skirtumas", quantity: 1, price: 50, vatRate: 21 }] }));
  assert.deepEqual(mine(), [[181.5, 121, 60.5]], "only the debit note is owed");
  db.prepare("INSERT INTO BankTransaction(id,companyId,date,clientName,notes,sum) VALUES(11,1,'2026-02-20','UAB Klientas','SF 000777',121),(12,1,'2026-11-28','UAB Klientas','SF 000777',60.5)").run();
  const found = suggestMatches(db, 1).filter(x => x.documentId === old).map(x => [x.bankTransactionId, x.amount, x.confidence]);
  assert.deepEqual(found[0], [11, 121, "high"], "the old payment is still recognised as the payment of the original");
  allocatePayment(db, 1, { bankTransactionId: 11, kind: "SALE", documentId: old, amount: 121 });
  assert.deepEqual(mine(), [[181.5, 121, 60.5]], "linking the old payment does not pay the debit note");
  assert.deepEqual(suggestMatches(db, 1).filter(x => x.documentId === old).map(x => [x.bankTransactionId, x.amount, x.confidence]), [[12, 60.5, "high"]]);
  allocatePayment(db, 1, { bankTransactionId: 12, kind: "SALE", documentId: old, amount: 60.5 });
  assert.deepEqual(mine(), []);
  assert.deepEqual(overpaidDocuments(db, 1).filter(x => x.id === old), []);
});

test("a debit note does not become the series of the next invoice, and the lists keep its own label", () => {
  assert.equal(require("../src/lib/sales-offers.ts").defaultInvoiceSeries(db, 1), "SF");
  for (const page of ["app/page.tsx", "app/invoices/page.tsx"]) assert.match(fs.readFileSync(path.join(__dirname, "../src", page), "utf8"), /docType !== 'KS' && s\.originalSaleId == null\) *\{? *s\.statusName/, page);
  assert.match(fs.readFileSync(path.join(__dirname, "../src/components/CreditNoteDialog.tsx"), "utf8"), /price: debit \? 0 : Number\(i\.price\)/, "the form starts without an increase");
});
