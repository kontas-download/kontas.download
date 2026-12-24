const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-offers-'));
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
const o = require('../src/lib/sales-offers.ts');
const { renderInvoicePdf } = require('../src/lib/invoice-pdf.ts');
const { invoiceFilename } = require('../src/lib/invoice-document.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'UAB Pardavėjas', '1', 'EUR', 0, datetime('now'), datetime('now'))").run();
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (2, 'UAB Kita', '2', 'EUR', 0, datetime('now'), datetime('now'))").run();
db.prepare("UPDATE Company SET taxMode='STANDARD_VAT', isVatPayer=1 WHERE id=1").run();
db.prepare("INSERT INTO Client(id,companyId,name,code,vatCode,createdAt,updatedAt) VALUES(1,1,'UAB Klientas','300111222','LT100000000011',datetime('now'),datetime('now'))").run();
db.prepare("INSERT INTO Client(id,companyId,name,code,createdAt,updatedAt) VALUES(2,2,'Svetimas','999',datetime('now'),datetime('now'))").run();
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
const items = [{ itemName: 'Konsultacija', quantity: 2, price: 50, vatRate: 21 }, { itemName: 'Kelionė', quantity: 1, price: 10.5, vatRate: 21 }];

test('a quote: numbered per kind and series, totals from the lines, wrong input refused, nothing posted', () => {
  const id = o.saveOffer(db, 1, { kind: 'QUOTE', date: '2026-12-01', dueDate: '2026-12-31', clientId: 1, items });
  const q = o.getOffer(db, 1, id);
  assert.equal(q.series, 'KP'); assert.equal(q.number, '000001'); assert.equal(q.status, 'DRAFT');
  assert.deepEqual([q.sumWithoutVat, q.vat, q.sumWithVat], [110.5, 23.21, 133.71]);
  assert.equal(q.clientName, 'UAB Klientas');
  assert.equal(o.nextOfferNumber(db, 1, 'QUOTE', 'KP'), '000002');
  assert.equal(o.nextOfferNumber(db, 1, 'ORDER', 'UZS'), '000001', 'every kind has its own numbers');
  assert.equal(refusal(() => o.saveOffer(db, 1, { kind: 'QUOTE', date: '2026-12-01', clientId: 2, items })).status, 400, 'a client of another company');
  assert.equal(refusal(() => o.saveOffer(db, 1, { kind: 'QUOTE', date: '2026-12-01', dueDate: '2026-11-01', clientId: 1, items })).status, 400);
  assert.equal(refusal(() => o.saveOffer(db, 1, { kind: 'BILL', date: '2026-12-01', clientId: 1, items })).status, 400);
  assert.equal(refusal(() => o.saveOffer(db, 1, { kind: 'QUOTE', date: '2026-12-01', clientId: 1, items: [] })).status, 400);
  assert.equal(refusal(() => o.saveOffer(db, 1, { kind: 'QUOTE', number: '000001', date: '2026-12-01', clientId: 1, items })).status, 409, 'the number is taken');
  o.saveOffer(db, 1, { id, date: '2026-12-02', dueDate: '2026-12-31', clientId: 1, items: [items[0]] });
  assert.equal(o.getOffer(db, 1, id).sumWithVat, 121); assert.equal(o.getOffer(db, 1, id).number, '000001', 'an edit keeps the number');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM GeneralEntry').get().n, 0);
  assert.equal(o.listOffers(db, 1, { year: 2026, kind: 'QUOTE' }).length, 1);
  assert.equal(o.listOffers(db, 2, { year: 2026 }).length, 0);
});

test('a non-VAT seller: VAT on a line is refused, lines carry 0 %', () => {
  db.prepare("UPDATE Company SET taxMode='NON_VAT', isVatPayer=0 WHERE id=1").run();
  assert.equal(refusal(() => o.saveOffer(db, 1, { kind: 'PROFORMA', date: '2026-12-03', clientId: 1, items })).status, 400);
  const id = o.saveOffer(db, 1, { kind: 'PROFORMA', date: '2026-12-03', clientId: 1, items: [{ itemName: 'Darbas', quantity: 1, price: 80 }] });
  assert.deepEqual([o.getOffer(db, 1, id).vat, o.getOffer(db, 1, id).sumWithVat, o.getOffer(db, 1, id).sellerVatMode], [0, 80, 'NON_VAT']);
  o.deleteOffer(db, 1, id);
  db.prepare("UPDATE Company SET taxMode='STANDARD_VAT', isVatPayer=1 WHERE id=1").run();
});

test('quote -> order -> invoice: lines copied, statuses follow, one invoice only, a deleted invoice reopens the order', () => {
  const quote = o.listOffers(db, 1, { year: 2026, kind: 'QUOTE' })[0].id;
  const order = o.convertOffer(db, 1, quote, 'ORDER', '2026-12-05');
  const pro = o.convertOffer(db, 1, quote, 'PROFORMA', '2026-12-05');
  assert.equal(o.getOffer(db, 1, pro).dueDate, null, 'a pro forma does not take the validity of the quote as its pay-by date');
  o.deleteOffer(db, 1, pro);
  assert.equal(o.getOffer(db, 1, quote).status, 'ACCEPTED');
  const ord = o.getOffer(db, 1, order);
  assert.equal(ord.dueDate, '2026-12-31', 'an order keeps the validity of the quote');
  assert.equal(ord.kind, 'ORDER'); assert.equal(ord.series, 'UZS'); assert.equal(ord.sourceOfferId, quote); assert.equal(ord.sumWithVat, 121);
  assert.equal(refusal(() => o.convertOffer(db, 1, order, 'QUOTE', '2026-12-05')).status, 400);
  const r = o.invoiceFromOffer(db, 1, order, { series: 'SF', saleDate: '2026-12-06', payUntil: '2026-12-20' });
  const sale = db.prepare('SELECT * FROM Sale WHERE id=?').get(r.saleId);
  assert.equal(sale.sumWithVat, 121); assert.equal(sale.clientId, 1); assert.equal(sale.statusName, 'Neapmokėta'); assert.equal(sale.number, '000001');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM SaleItem WHERE saleId=?').get(r.saleId).n, 1);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM GeneralEntry WHERE sourceType='SALE' AND sourceId=?").get(r.saleId).n > 0, 'the invoice posts like any invoice');
  assert.equal(o.getOffer(db, 1, order).status, 'INVOICED'); assert.equal(o.getOffer(db, 1, order).saleId, r.saleId);
  assert.equal(refusal(() => o.invoiceFromOffer(db, 1, order, { saleDate: '2026-12-06' })).status, 409);
  assert.equal(refusal(() => o.saveOffer(db, 1, { id: order, date: '2026-12-05', clientId: 1, items })).status, 409, 'an invoiced document cannot change');
  assert.equal(refusal(() => o.deleteOffer(db, 1, order)).status, 409);
  assert.equal(refusal(() => o.setOfferStatus(db, 1, order, 'DRAFT')).status, 409);
  db.prepare('DELETE FROM SaleItem WHERE saleId=?').run(r.saleId);
  db.prepare('DELETE FROM Sale WHERE id=?').run(r.saleId);
  assert.deepEqual([o.getOffer(db, 1, order).status, o.getOffer(db, 1, order).saleId], ['ACCEPTED', null]);
  assert.equal(o.setOfferStatus(db, 1, order, 'CANCELLED').status, 'CANCELLED');
  assert.equal(refusal(() => o.invoiceFromOffer(db, 1, order, { saleDate: '2026-12-06' })).status, 409, 'a cancelled document is not invoiced');
});

test('the PDF: title of the kind, valid-until line, not-an-invoice note, own file name', async () => {
  const quote = o.listOffers(db, 1, { year: 2026, kind: 'QUOTE' })[0].id;
  const doc = o.offerDocument(db, 1, quote, 'lt');
  assert.equal(doc.offer.kind, 'QUOTE'); assert.equal(doc.number, 'KP 000001'); assert.equal(invoiceFilename(doc), 'Quote-KP_000001.pdf');
  const { invoiceDefinition } = require('../src/lib/invoice-pdf.ts');
  const flat = JSON.stringify(invoiceDefinition(doc).content);
  assert.match(flat, /KOMERCINIS PASIŪLYMAS/); assert.match(flat, /Galioja iki: 2026-12-31/); assert.match(flat, /nėra sąskaita faktūra/);
  assert.doesNotMatch(flat, /PVM SĄSKAITA FAKTŪRA/);
  const pro = o.saveOffer(db, 1, { kind: 'PROFORMA', date: '2026-12-07', dueDate: '2026-12-14', clientId: 1, items });
  const pflat = JSON.stringify(invoiceDefinition(o.offerDocument(db, 1, pro, 'en')).content);
  assert.match(pflat, /PRO FORMA INVOICE/); assert.match(pflat, /Pay by: 2026-12-14/); assert.match(pflat, /not a VAT invoice/);
  const pdf = await renderInvoicePdf(o.offerDocument(db, 1, pro, 'ru'));
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  fs.writeFileSync(path.join(temp, 'proforma.pdf'), pdf);
  if (process.env.KEEP_PDF) fs.copyFileSync(path.join(temp, 'proforma.pdf'), process.env.KEEP_PDF);
});
