const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-paystatus-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
fixture.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'Company A', '111', 'EUR', 0, datetime('now'), datetime('now'))").run();
fixture.close();
const jar = new Map();
const realLoad = Module._load;
Module._load = function(name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: key => jar.has(key) ? { value: jar.get(key) } : undefined }) };
  if (name === 'next/navigation') return { redirect: url => { throw new Error('redirect:' + url); } };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const auth = require('../src/lib/auth.ts');
const { getDb } = require('../src/lib/db.ts');
const { openDocuments } = require('../src/lib/payments.ts');
const db = getDb();
const request = (method, body) => new Request('http://localhost:3000/api/test', { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
const context = id => ({ params: Promise.resolve({ id: String(id) }) });

test('invoice payment status: paid settles through the journal, unpaid reverses it', async t => {
  db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(1,'s@example.test','S','unused','admin',datetime('now'))").run();
  jar.set('auth_session', auth.createSessionToken({ id: 1 })); jar.set('active_company_id', '1');
  db.prepare("UPDATE Company SET taxMode='NON_VAT',isVatPayer=0 WHERE id=1").run();
  const invoices = require('../src/app/api/invoices/route.ts');
  const status = require('../src/app/api/invoices/[id]/payment-status/route.ts');
  const credit = require('../src/app/api/invoices/[id]/credit/route.ts');
  const sale = async (number, price) => (await (await invoices.POST(request('POST', { statusName: 'Neapmokėta', series: 'SF', number, saleDate: '2026-09-01', clientName: 'Klientas', items: [{ itemName: 'x', quantity: 1, price, vatRate: 0 }] }))).json()).sale;
  const set = (id, value) => status.POST(request('POST', { status: value }), context(id));
  const isOpen = id => openDocuments(db, 1).some(d => d.kind === 'SALE' && d.id === id);

  await t.test('marking paid creates a cash settlement and a journal entry, and closes the invoice', async () => {
    const s = await sale('701', 120);
    assert.ok(isOpen(s.id));
    const res = await set(s.id, 'paid');
    assert.equal(res.status, 200);
    const body = await res.json(); assert.equal(body.sale.statusName, 'Apmokėta'); assert.deepEqual(body.payments.map(p => [p.method, p.amount]), [['CASH', 120]]);
    assert.equal(db.prepare('SELECT SUM(amount) a FROM ManualSettlement WHERE saleId=?').get(s.id).a, 120);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM GeneralEntry WHERE sourceType='SETTLEMENT' AND creditAccount='2410'").get().c, 1);
    assert.ok(!isOpen(s.id));
    assert.equal((await set(s.id, 'paid')).status, 200, 'repeating paid is harmless');
    assert.equal(db.prepare('SELECT COUNT(*) c FROM ManualSettlement WHERE saleId=?').get(s.id).c, 1);
  });

  await t.test('marking unpaid removes the manual settlement and its journal entry', async () => {
    const s = await sale('702', 80);
    await set(s.id, 'paid');
    const res = await set(s.id, 'unpaid');
    assert.equal(res.status, 200);
    const body = await res.json(); assert.equal(body.sale.statusName, 'Neapmokėta'); assert.deepEqual(body.payments, []);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM ManualSettlement WHERE saleId=?').get(s.id).c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM GeneralEntry WHERE sourceType='SETTLEMENT' AND docNumber=?").get('SF 702').c, 0);
    assert.ok(isOpen(s.id));
  });

  await t.test('money linked from the bank is not removed from here', async () => {
    const s = await sale('703', 50);
    const tx = Number(db.prepare("INSERT INTO BankTransaction(companyId,date,sum,clientName,notes) VALUES(1,'2026-10-01',50,'Klientas','703')").run().lastInsertRowid);
    db.prepare('INSERT INTO PaymentAllocation(companyId,bankTransactionId,saleId,amount,createdAt) VALUES(1,?,?,50,?)').run(tx, s.id, Date.now());
    assert.deepEqual(require('../src/lib/payments.ts').salePayments(db, 1).get(s.id), [{ method: 'BANK', date: '2026-10-01', amount: 50, settlementId: null }]);
    const res = await set(s.id, 'unpaid');
    assert.equal(res.status, 409);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM PaymentAllocation WHERE saleId=?').get(s.id).c, 1);
  });

  await t.test('credit notes, unknown values, foreign ids and anonymous callers are rejected', async () => {
    const s = await sale('704', 30);
    const cn = await (await credit.POST(request('POST', { number: 'KS-704', saleDate: '2026-10-05', reason: 'x', items: [{ itemName: 'x', quantity: 1, price: 10, vatRate: 0 }] }), context(s.id))).json();
    const creditId = cn.sale?.id ?? cn.id;
    assert.ok(creditId, 'credit note was created: ' + JSON.stringify(cn).slice(0, 120));
    assert.equal((await set(creditId, 'paid')).status, 409);
    assert.equal((await set(s.id, 'maybe')).status, 400);
    assert.equal((await set(999999, 'paid')).status, 404);
    jar.delete('auth_session');
    assert.equal((await set(s.id, 'paid')).status, 401);
  });
});

test('cash book and cash orders', async () => {
  const C = require('../src/lib/cash-book.ts'), route = require('../src/app/api/cash/route.ts'), pdfRoute = require('../src/app/api/cash/pdf/route.ts'), orderPdf = require('../src/app/api/cash/orders/[id]/pdf/route.ts');
  const { exportCompany, importCompanyPackage } = require('../src/lib/company-package.ts');
  const invoices = require('../src/app/api/invoices/route.ts'), status = require('../src/app/api/invoices/[id]/payment-status/route.ts');
  jar.set('auth_session', auth.createSessionToken({ id: 1 })); jar.set('active_company_id', '1');
  assert.equal(C.amountInWords(500), 'Penki šimtai eurų 00 ct');
  assert.equal(C.amountInWords(1), 'Vienas euras 00 ct');
  assert.equal(C.amountInWords(0.07), 'Nulis eurų 07 ct');
  assert.equal(C.amountInWords(1241.5), 'Vienas tūkstantis du šimtai keturiasdešimt vienas euras 50 ct');
  assert.equal(C.amountInWords(21012.99), 'Dvidešimt vienas tūkstantis dvylika eurų 99 ct');
  assert.equal(C.amountInWords(3000115), 'Trys milijonai vienas šimtas penkiolika eurų 00 ct');
  db.prepare('DELETE FROM GeneralEntry WHERE companyId=1 AND (debitAccount=? OR creditAccount=?)').run('272', '272');
  const entry = (date, d, c, amount, text) => Number(db.prepare('INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,clientName,description) VALUES(1,?,?,?,?,?,?,?)').run(date, 'D1', d, c, amount, 'X', text).lastInsertRowid);
  entry('2026-08-31', '272', '2710', 100, 'Išimta iš banko');
  const spent = entry('2026-09-10', '6118', '272', 30, 'Pašto išlaidos');
  entry('2026-09-11', '272', '2721', 5, 'tarp kasų');
  const s = (await (await invoices.POST(request('POST', { statusName: 'Neapmokėta', series: 'SF', number: '801', saleDate: '2026-09-01', clientName: 'Klientas', items: [{ itemName: 'x', quantity: 1, price: 50, vatRate: 0 }] }))).json()).sale;
  const pay = async value => (await (await status.POST(request('POST', { status: value }), context(s.id))).json()).payments;
  const [{ settlementId, date }] = await pay('paid');
  const book = () => C.cashBook(db, 1, '2026-09-01', '2099-12-31');
  let b = book();
  assert.deepEqual([b.opening, b.income, b.expense, b.closing, b.rows.map(r => r.balance)], [100, 50, 30, 120, [70, 120]]);
  // numbers follow each other, a repeated request returns the same order
  const issue = async source => { const r = await route.POST(request('POST', { source })); return [r.status, (await r.json()).order]; };
  const [code, first] = await issue(`SETTLEMENT:${settlementId}`);
  assert.deepEqual([code, first.label], [200, 'KPO-0001']);
  assert.deepEqual((await issue(`SETTLEMENT:${settlementId}`))[1], first);
  assert.equal((await issue(`ENTRY:${spent}`))[1].label, 'KIO-0001');
  assert.equal((await issue('SETTLEMENT:999999'))[0], 404); assert.equal((await issue('x'))[0], 400);
  const o = C.cashOrder(db, 1, first.id);
  assert.deepEqual([o.type, o.date, o.amount, o.party, o.basis, o.account, o.cancelled], ['IN', date, 50, 'Klientas', 'Apmokėjimas pagal sąskaitą SF 801', '2410', false]);
  assert.throws(() => db.prepare('UPDATE CashOrder SET amount=1').run(), /cannot be edited/);
  assert.throws(() => C.cashOrder(db, 2, first.id), e => e.status === 404, 'another company');
  for (const res of [await orderPdf.GET(request('GET'), context(first.id)), await pdfRoute.GET(new Request('http://localhost:3000/api/cash/pdf?from=2026-09-01&to=2026-12-31'))]) { assert.equal(res.status, 200); assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), '%PDF-'); }
  const payerCopy = JSON.stringify(require('../src/lib/cash-pdf.ts').cashOrderDefinition({ name: 'A' }, o).content[2]);
  assert.ok(payerCopy.includes('Mokėtojo') && !payerCopy.includes('2410'), 'no accounts on the copy of the payer');
  assert.equal((await route.GET(new Request('http://localhost:3000/api/cash?from=2026-09-02&to=2026-09-01'))).status, 400);
  // the package keeps the orders and their movements
  const copied = importCompanyPackage(db, JSON.parse(JSON.stringify(exportCompany(db, 1))), { commit: true, name: 'Kopija', allowDuplicateCode: true });
  assert.deepEqual(copied.problems, []);
  assert.deepEqual(C.cashBook(db, copied.companyId, '2026-09-01', '2099-12-31').rows.map(r => r.order?.label), ['KIO-0001', 'KPO-0001']);
  // the payment is withdrawn: its order is cancelled and the number is not used again
  await pay('unpaid'); b = book();
  assert.deepEqual([b.closing, b.cancelled.map(x => x.label), C.cashOrder(db, 1, first.id).cancelled], [70, ['KPO-0001'], true]);
  const [again] = await pay('paid');
  assert.equal((await issue(`SETTLEMENT:${again.settlementId}`))[1].label, 'KPO-0002');
  entry('2026-09-05', '6118', '272', 500, 'per daug'); assert.equal(book().negativeOn, '2026-09-05');
});
