const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-peppol-'));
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
const { createInvoice } = require('../src/lib/sales.ts');
const { createDebitNote } = require('../src/lib/debit-notes.ts');
const { peppolInvoice, PEPPOL_CUSTOMIZATION, PEPPOL_PROFILE } = require('../src/lib/peppol-invoice.ts');
const { parseUblInvoice } = require('../src/lib/ubl-invoice.ts');
const { XMLParser } = require('fast-xml-parser');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, vatCode, address, bankIban, bankSwift, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'UAB Pardavėjas', '300000001', 'LT100000000001', 'Gedimino pr. 1, Vilnius', 'LT12 3456 7890 1234 5678', 'TESTLT22', 'EUR', 0, datetime('now'), datetime('now'))").run();
db.prepare("UPDATE Company SET taxMode='STANDARD_VAT', isVatPayer=1 WHERE id=1").run();
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (2, 'MB Nemokėtoja', '300000002', 'EUR', 0, datetime('now'), datetime('now'))").run();
db.prepare("UPDATE Company SET taxMode='NON_VAT', isVatPayer=0 WHERE id=2").run();
for (const [id, company, country] of [[1, 1, 'Lietuva'], [2, 2, 'Lietuva'], [3, 1, 'Latvija']]) db.prepare("INSERT INTO Client(id,companyId,name,code,vatCode,isVatPayer,address,city,countryName,createdAt,updatedAt) VALUES(?,?,'Savivaldybės administracija','188710061','LT887100610',1,'Laisvės al. 2','Kaunas',?,datetime('now'),datetime('now'))").run(id, company, country);
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
const invoice = (company, client, number, items, extra = {}) => createInvoice(company, { series: 'SF', number, saleDate: '2026-11-10', payUntil: '2026-11-24', statusName: 'Neapmokėta', clientId: client, clientName: 'Savivaldybės administracija', clientCode: '188710061', clientVatCode: company === 1 ? 'LT887100610' : '', items, ...extra }).saleId;
const tree = xml => new XMLParser({ ignoreAttributes: false, removeNSPrefix: true }).parse(xml);
const order = (xml, names) => { const at = names.map(n => xml.indexOf(n)); assert.ok(at.every(i => i >= 0), 'all present: ' + names.filter((n, i) => at[i] < 0)); assert.deepEqual([...at].sort((a, b) => a - b), at, 'UBL element order'); };

let sf;
test('an invoice of a VAT payer: Peppol BIS 3.0 header, parties, VAT S, totals; our own UBL import reads it back', () => {
  sf = invoice(1, 1, '000001', [{ itemName: 'Konsultacijos', itemCode: 'K-1', quantity: 3, price: 33.33, vatRate: 21 }, { itemName: 'Kelionė', quantity: 1, price: 10, vatRate: 21 }]);
  assert.equal(refusal(() => peppolInvoice(sf, 1, '')).status, 400, 'the buyer reference is mandatory (PEPPOL-EN16931-R003)');
  const { xml, kind, filename } = peppolInvoice(sf, 1, 'Sutartis Nr. 15-2026');
  assert.equal(kind, 'Invoice'); assert.equal(filename, 'Invoice-SF_000001.xml');
  order(xml, ['<cbc:CustomizationID>', '<cbc:ProfileID>', '<cbc:ID>SF 000001', '<cbc:IssueDate>', '<cbc:DueDate>', '<cbc:InvoiceTypeCode>380', '<cbc:DocumentCurrencyCode>', '<cbc:BuyerReference>', '<cac:AccountingSupplierParty>', '<cac:AccountingCustomerParty>', '<cac:PaymentMeans>', '<cac:TaxTotal>', '<cac:LegalMonetaryTotal>', '<cac:InvoiceLine>']);
  const t = tree(xml).Invoice;
  assert.equal(t.CustomizationID, PEPPOL_CUSTOMIZATION); assert.equal(t.ProfileID, PEPPOL_PROFILE); assert.equal(t.BuyerReference, 'Sutartis Nr. 15-2026');
  const seller = t.AccountingSupplierParty.Party, buyer = t.AccountingCustomerParty.Party;
  assert.deepEqual([seller.EndpointID['@_schemeID'], String(seller.EndpointID['#text']), seller.PartyTaxScheme.CompanyID, seller.PostalAddress.Country.IdentificationCode], ['0200', '300000001', 'LT100000000001', 'LT']);
  assert.deepEqual([String(buyer.EndpointID['#text']), buyer.PartyTaxScheme.CompanyID, buyer.PostalAddress.CityName], ['188710061', 'LT887100610', 'Kaunas']);
  assert.deepEqual([String(t.PaymentMeans.PaymentMeansCode['#text']), t.PaymentMeans.PayeeFinancialAccount.ID], ['58', 'LT123456789012345678']);
  const sub = t.TaxTotal.TaxSubtotal;
  assert.deepEqual([sub.TaxCategory.ID, Number(sub.TaxCategory.Percent), Number(sub.TaxableAmount['#text']), Number(sub.TaxAmount['#text'])], ['S', 21, 109.99, 23.1]);
  assert.equal(sub.TaxCategory.TaxExemptionReason, undefined, 'BR-S-10');
  const sale = db.prepare('SELECT sumWithVat FROM Sale WHERE id=?').get(sf);
  assert.equal(Number(t.LegalMonetaryTotal.PayableAmount['#text']), sale.sumWithVat, 'payable = stored total');
  const back = parseUblInvoice(xml);
  assert.deepEqual(back.issues, []);
  assert.deepEqual([back.invoice.kind, back.invoice.number, back.invoice.supplier.regNumber, back.invoice.lines.length], ['invoice', 'SF 000001', '300000001', 2]);
});

test('a credit note becomes a UBL CreditNote 381 with positive amounts and a reference; a debit note an Invoice with a reference', () => {
  const ks = Number(db.prepare("INSERT INTO Sale (companyId, series, number, saleDate, statusName, warehouseName, clientId, clientName, clientCode, clientVatCode, sumWithoutVat, vat, sumWithVat, currencyCode, sellerIsVatPayer, sellerVatMode, docType, originalSaleId, correctionReason, createdAt) VALUES (1,'KS','000001','2026-11-15','Kreditinė','Pagrindinis',1,'Savivaldybės administracija','188710061','LT887100610',-10,-2.1,-12.1,'EUR',1,'STANDARD_VAT','KS',?,'Grąžinimas',datetime('now'))").run(sf).lastInsertRowid);
  db.prepare("INSERT INTO SaleItem (saleId,itemName,quantity,price,priceWithVat,vatRate,sumWithoutVat,sumWithVat,warehouseName) VALUES (?,'Kelionė',-1,10,12.1,21,-10,-12.1,'Pagrindinis')").run(ks);
  const cn = peppolInvoice(ks, 1, 'Sutartis Nr. 15-2026');
  assert.equal(cn.kind, 'CreditNote');
  order(cn.xml, ['<cbc:CreditNoteTypeCode>381', '<cbc:Note>Grąžinimas', '<cbc:BuyerReference>', '<cac:BillingReference>', '<cac:AccountingSupplierParty>', '<cac:TaxTotal>', '<cac:LegalMonetaryTotal>', '<cac:CreditNoteLine>']);
  const c = tree(cn.xml).CreditNote;
  assert.deepEqual([c.BillingReference.InvoiceDocumentReference.ID, c.BillingReference.InvoiceDocumentReference.IssueDate], ['SF 000001', '2026-11-10']);
  assert.deepEqual([Number(c.LegalMonetaryTotal.PayableAmount['#text']), Number(c.CreditNoteLine.CreditedQuantity['#text']), Number(c.CreditNoteLine.Price.PriceAmount['#text'])], [12.1, 1, 10]);
  assert.equal(c.PaymentMeans, undefined); assert.equal(c.DueDate, undefined);
  assert.equal(parseUblInvoice(cn.xml).invoice.kind, 'credit');
  const ds = createDebitNote(db, 1, sf, { number: '', saleDate: '2026-11-20', reason: 'Kainos patikslinimas', items: [{ itemName: 'Kainos skirtumas', quantity: 1, price: 5, vatRate: 21 }] }).saleId;
  const d = tree(peppolInvoice(ds, 1, 'Sutartis Nr. 15-2026').xml).Invoice;
  assert.deepEqual([String(d.InvoiceTypeCode), d.BillingReference.InvoiceDocumentReference.ID, Number(d.LegalMonetaryTotal.PayableAmount['#text'])], ['380', 'SF 000001', 6.05]);
});

test('a seller that is not a VAT payer: category O with VATEX-EU-O and no VAT identifiers (BR-O-02, BR-O-10)', () => {
  const id = invoice(2, 2, '000001', [{ itemName: 'Paslauga', quantity: 1, price: 150, vatRate: 0 }]);
  const { xml } = peppolInvoice(id, 2, 'Užsakymas 7');
  const t = tree(xml).Invoice;
  assert.equal(t.AccountingSupplierParty.Party.PartyTaxScheme, undefined); assert.equal(t.AccountingCustomerParty.Party.PartyTaxScheme, undefined);
  assert.equal(t.PaymentMeans, undefined, 'no IBAN in the company card: no payment means');
  const cat = t.TaxTotal.TaxSubtotal.TaxCategory;
  assert.deepEqual([cat.ID, cat.Percent, cat.TaxExemptionReasonCode, Number(t.TaxTotal.TaxAmount['#text'])], ['O', undefined, 'VATEX-EU-O', 0]);
  assert.equal(t.InvoiceLine.Item.ClassifiedTaxCategory.Percent, undefined, 'BR-O-05');
  assert.deepEqual(parseUblInvoice(xml).issues, [], 'our own import accepts an invoice of a seller that is not a VAT payer');
});

test('refusals: a 0 % line without a fitting i.SAF code, a foreign buyer, the SVS scheme, another currency', () => {
  const zero = invoice(1, 1, '000002', [{ itemName: 'Mokymai', quantity: 1, price: 100, vatRate: 0 }]);
  assert.match(refusal(() => peppolInvoice(zero, 1, 'X')).message, /i\.SAF kodą/);
  const item = db.prepare('SELECT id FROM SaleItem WHERE saleId=?').get(zero).id;
  db.prepare("INSERT INTO TaxLineCode(companyId,kind,itemId,taxCode,note,updatedAt) VALUES(1,'SALE',?,'PVM5','',?)").run(item, Date.now());
  const e = tree(peppolInvoice(zero, 1, 'X').xml).Invoice.TaxTotal.TaxSubtotal.TaxCategory;
  assert.equal(e.ID, 'E'); assert.ok(e.TaxExemptionReason, 'BR-E-10');
  assert.match(refusal(() => peppolInvoice(invoice(1, 3, '000003', [{ itemName: 'x', quantity: 1, price: 1, vatRate: 21 }]), 1, 'X')).message, /Lietuvos pirkėjams/);
  const svs = invoice(1, 1, '000004', [{ itemName: 'x', quantity: 1, price: 1, vatRate: 21 }]);
  db.prepare("UPDATE Sale SET sellerVatMode='SVS_LT', vat=0, sumWithVat=sumWithoutVat WHERE id=?").run(svs);
  db.prepare('UPDATE SaleItem SET sumWithVat=sumWithoutVat, vatRate=0 WHERE saleId=?').run(svs);
  assert.match(refusal(() => peppolInvoice(svs, 1, 'X')).message, /SVS/);
  const usd = invoice(1, 1, '000005', [{ itemName: 'x', quantity: 1, price: 1, vatRate: 21 }]);
  db.prepare("UPDATE Sale SET currencyCode='USD' WHERE id=?").run(usd);
  assert.match(refusal(() => peppolInvoice(usd, 1, 'X')).message, /eurais/);
});

test("only codes that fit a Lithuanian buyer are exported: margin scheme, private use, export and EU supplies are refused", () => {
  let n = 100;
  const coded = (rate, code) => { const id = invoice(1, 1, String(++n), [{ itemName: "x", quantity: 1, price: 100, vatRate: rate }]); db.prepare("INSERT INTO TaxLineCode(companyId,kind,itemId,taxCode,note,updatedAt) SELECT 1,'SALE',id,?,'',1 FROM SaleItem WHERE saleId=?").run(code, id); return id; };
  for (const [rate, code] of [[21, "PVM32"], [21, "PVM6"], [21, "PVM9"], [0, "PVM12"], [0, "PVM13"], [0, "PVM15"], [0, "PVM33"]]) assert.equal(refusal(() => peppolInvoice(coded(rate, code), 1, "X")).status, 409, code);
  for (const [rate, code, category] of [[21, "PVM1", "S"], [9, "PVM2", "S"], [0, "PVM25", "AE"], [0, "PVM14", "Z"], [0, "PVM5", "E"]]) assert.equal(tree(peppolInvoice(coded(rate, code), 1, "X").xml).Invoice.TaxTotal.TaxSubtotal.TaxCategory.ID, category, code);
});

test("the VAT of the file is the VAT of the issued invoice; a buyer with a foreign VAT code and no country is refused", () => {
  const id = invoice(1, 1, "000200", Array.from({ length: 60 }, () => ({ itemName: "x", quantity: 1, price: 0.33, vatRate: 21 })));
  const t = tree(peppolInvoice(id, 1, "X").xml).Invoice, s = db.prepare("SELECT vat, sumWithVat FROM Sale WHERE id=?").get(id);
  assert.deepEqual([Number(t.TaxTotal.TaxAmount["#text"]), Number(t.LegalMonetaryTotal.TaxInclusiveAmount["#text"]), t.LegalMonetaryTotal.PayableRoundingAmount], [s.vat, s.sumWithVat, undefined]);
  db.prepare("INSERT INTO Client(id,companyId,name,code,vatCode,createdAt,updatedAt) VALUES(9,1,'SIA','40000000001','LV40000000001',datetime('now'),datetime('now'))").run();
  assert.match(refusal(() => peppolInvoice(invoice(1, 9, "000201", [{ itemName: "x", quantity: 1, price: 1, vatRate: 21 }], { clientVatCode: "LV40000000001" }), 1, "X")).message, /Lietuvos pirkėjams/);
});

// Set PEPPOL_OUT to a folder to keep one file of every kind for the official validator (OpenPEPPOL schematron rules).
test("samples for the official validator", { skip: !process.env.PEPPOL_OUT }, () => {
  for (const s of db.prepare("SELECT id, companyId, series, number FROM Sale").all()) {
    let r; try { r = peppolInvoice(s.id, s.companyId, "Sutartis 1"); } catch { continue; }
    fs.writeFileSync(path.join(process.env.PEPPOL_OUT, s.companyId + "-" + r.filename), r.xml);
  }
});
