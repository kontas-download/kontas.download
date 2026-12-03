const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
process.env.SMTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-bankrules-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
const company = fixture.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (?, ?, ?, 'EUR', 0, datetime('now'), datetime('now'))");
company.run(1, 'Company A', '111');
company.run(2, 'Company B', '222');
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
const { parseCamt053, looksLikeXml } = require('../src/lib/bank-camt.ts');
const db = getDb();
const request = (method, body) => new Request('http://localhost:3000/api/test', { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });

const bankApi = require('../src/lib/bank-sync/index.ts');
const eb = require('../src/lib/bank-sync/enablebanking.ts');
const P = bankApi.getProvider('enablebanking');
const ctxp = provider => ({ params: Promise.resolve({ provider }) });
const EB = ctxp('enablebanking');
const { saveBaseUrl } = require('../src/lib/api-access.ts');
const settingsRoute = require('../src/app/api/bank/connect/[provider]/settings/route.ts');
const startRoute = require('../src/app/api/bank/connect/[provider]/start/route.ts');
const callbackRoute = require('../src/app/api/bank/connect/[provider]/callback/route.ts');
const accountsRoute = require('../src/app/api/bank/connect/[provider]/accounts/route.ts');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const NOW = new Date('2026-12-03T10:00:00Z');
const IBAN = 'LT123456789012345678';

const tx = (o) => ({ entry_reference: o.ref, transaction_amount: { amount: o.amount, currency: o.ccy || 'EUR' }, credit_debit_indicator: o.dir, status: o.status || 'BOOK', booking_date: o.date, creditor: { name: o.creditor }, debtor: { name: o.debtor }, remittance_information: o.info || ['SF 1', 'x'], reference_number: o.refno });
// Router-style fetch mock; records calls. txPages: array of response bodies returned in order for the transactions endpoint.
function mockFetch(opts = {}) {
  const calls = [];
  const pages = [...(opts.txPages || [])];
  const fn = async (url, init = {}) => {
    const u = new URL(url); calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
    if (u.pathname === '/aspsps') return reply(200, { aspsps: [{ name: 'Swedbank', country: 'LT', maximum_consent_validity: 15552000, psu_types: ['business'] }] });
    if (u.pathname === '/auth') return reply(200, { url: 'https://bank.example/auth', authorization_id: 'a1' });
    if (u.pathname === '/sessions' && init.method === 'POST') return reply(200, { session_id: opts.sessionId || 'S1', accounts: [{ uid: 'acc-1', account_id: { iban: 'LT12 3456 7890 1234 5678' }, name: 'Main', currency: 'EUR' }], access: { valid_until: '2027-05-30T00:00:00Z' } });
    if (/^\/sessions\//.test(u.pathname)) return reply(200, { status: opts.sessionStatus || 'AUTHORIZED' });
    if (/\/transactions$/.test(u.pathname)) { if (opts.txError) return reply(opts.txError.status, opts.txError.body); return reply(200, pages.shift() || { transactions: [], continuation_key: null }); }
    return reply(404, { message: 'nope' });
  };
  fn.calls = calls;
  return fn;
}
const reset = () => { for (const t of ['BankApiAuthState', 'BankApiAccount', 'BankApiSession', 'BankTransaction', 'AutomationRun']) db.prepare(`DELETE FROM ${t}`).run(); };
const connect = async (companyId, fetch, now = NOW) => {
  const { state } = await bankApi.startAuthorization(db, companyId, P, { name: 'Swedbank', country: 'LT' }, { fetch, now });
  await bankApi.completeAuthorization(db, companyId, P, 'code', state, { fetch, now });
  return db.prepare('SELECT id FROM BankApiAccount WHERE companyId=? ORDER BY id DESC').get(companyId).id;
};

const R = require('../src/lib/bank-rules.ts');
const rulesRoute = require('../src/app/api/bank/rules/route.ts');
const applyRoute = require('../src/app/api/bank/rules/apply/route.ts');
const bankRoute = require('../src/app/api/bank/[id]/route.ts');
const pay = require('../src/lib/payments.ts');
const SODRA = 'VALSTYBINIO SOCIALINIO DRAUDIMO FONDO VALDYBA PRIE SOCIALINĖS APSAUGOS IR DARBO MINISTERIJOS';
const VMI = 'VALSTYBINĖ MOKESČIŲ INSPEKCIJA PRIE LIETUVOS RESPUBLIKOS FINANSŲ MINISTERIJOS';
const entry = id => { const e = db.prepare("SELECT debitAccount d,creditAccount c,amount a FROM GeneralEntry WHERE sourceType='BANK' AND sourceId=?").all(id); assert.equal(e.length, 1); return `${e[0].d}/${e[0].c} ${e[0].a}`; };
const add = (sum, name, notes, batch = 'sync:enablebanking:x', date = '2026-11-16') => Number(db.prepare("INSERT INTO BankTransaction(companyId,date,sum,clientName,notes,correspondenceAccountCode,accountingBankInternalName,importBatch) VALUES(1,?,?,?,?,'2710',?,?)").run(date, sum, name, notes, IBAN, batch).lastInsertRowid);

test('setup', async () => {
  const acc = db.prepare('INSERT OR IGNORE INTO ChartOfAccount(code,name) VALUES(?,?)');
  for (const [c, n] of [['2410', 'Pirkėjai'], ['4430', 'Tiekėjai'], ['2710', 'Bankas'], ['2711', 'Sąskaita Swed 5678'], ['2713', 'Swed 3904'], ['272', 'Kasa'], ['273', 'Pinigai kelyje'], ['2443', 'Permoka'], ['2444', 'VSDF'], ['4480', 'DU'], ['4481', 'GPM'], ['4482', 'VSD'], ['4493', 'Kiti'], ['44941', 'Paslaugų sutartis'], ['44942', 'MB VSD'], ['44943', 'MB PSD'], ['6118', 'Sąnaudos']]) acc.run(c, n);
  db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(1,'c@example.test','C','unused','admin',datetime('now'))").run();
  jar.set('auth_session', auth.createSessionToken({ id: 1 })); jar.set('active_company_id', '1');
  saveBaseUrl(db, 'https://kontas.example');
  assert.equal((await settingsRoute.PUT(request('PUT', { applicationId: 'app-1', privateKey: pem, enabled: true }), EB)).status, 200);
});

test('standard rules', () => {
  const of = (sum, clientName, notes, counterIban) => R.bankClassifier(db, 1)({ sum, clientName, notes, counterIban });
  assert.equal(of(-80.48, SODRA, '322'), '44943');
  assert.equal(of(-10, SODRA, '310'), '44942');
  assert.equal(of(-18.08, SODRA, '252'), '4482');
  assert.equal(of(-18.08, SODRA, '3225'), '4482', 'a code fits only as a whole');
  assert.equal(of(-15, VMI, '1311'), '4481');
  assert.equal(of(-15, VMI, '1001'), '4493');
  assert.equal(of(15, VMI, 'x'), '2443');
  assert.equal(of(-300, 'Vardas Pavardė', 'Atlyginimas pagal paslaugų sutartį'), '44941');
  assert.equal(of(-40, 'Vardas Pavardė', 'Atlyginimas'), '4480');
  assert.equal(of(-4.5, 'Swedbank', 'Minimalus kasdienių paslaugų mokestis 2026.11'), '6118');
  assert.equal(of(-4.5, 'UAB Tiekėjas', 'Mėnesinis mokestis'), null);
  assert.equal(of(-5, 'Sebastijonas UAB', 'Mokestis už paslaugas'), null, 'a short bank name fits only as a whole word');
  assert.equal(of(-5, 'AB SEB bankas', 'Mokestis'), '6118');
  assert.equal(of(25, 'Shop', 'GRĄŽINIMAS 535550******0000'), '4430');
  assert.equal(of(160, 'UAB Pirkėjas', 'PARD000614'), null);
  assert.equal(of(-59, 'IKEA STORE', 'PIRKINYS'), null);
  assert.equal(of(-100, 'Company A', 'Pervedimas'), '273', 'own company on the other side');
});

test('sync posts to the right accounts; own transfers meet in 273', async () => {
  reset();
  const id = await connect(1, mockFetch());
  assert.equal(db.prepare('SELECT ledgerAccount a FROM BankApiAccount WHERE id=?').get(id).a, '2711');
  const own = { ...tx({ ref: 'o', amount: '50.00', dir: 'DBIT', date: '2026-11-18', creditor: 'X', info: ['p'] }), creditor_account: { iban: IBAN } };
  await bankApi.syncAccount(db, 1, id, { now: NOW, fetch: mockFetch({ txPages: [{ continuation_key: null, transactions: [tx({ ref: 'a', amount: '18.08', dir: 'DBIT', date: '2026-11-16', creditor: SODRA, info: ['252'] }), tx({ ref: 'b', amount: '160.00', dir: 'CRDT', date: '2026-11-16', debtor: 'UAB P', info: ['PARD1'] }), own] }] }) });
  assert.deepEqual(db.prepare('SELECT id FROM BankTransaction ORDER BY id').all().map(r => entry(r.id)), ['4482/2711 18.08', '2711/2410 160', '273/2711 50']);
});

test('rows imported earlier change only after confirmation; linked, locked, hand-set and file rows stay', async () => {
  reset();
  await connect(1, mockFetch());
  const wage = add(-40, 'V P', 'Atlyginimas'), shop = add(-59, 'IKEA', 'PIRKINYS'), file = add(-41, 'V P', 'Atlyginimas', null), locked = add(-42, 'V P', 'Atlyginimas', undefined, '2026-01-10'), hand = add(-43, 'V P', 'Atlyginimas');
  db.prepare("UPDATE BankTransaction SET counterAccount='4493' WHERE id=?").run(hand);
  const purchase = Number(db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat) VALUES(1,'P1','2026-11-16','V P',44,0,44)").run().lastInsertRowid);
  const linked = add(-44, 'V P', 'Atlyginimas');
  pay.allocatePayment(db, 1, { bankTransactionId: linked, kind: 'PURCHASE', documentId: purchase, amount: 44 });
  db.prepare("INSERT OR REPLACE INTO AccountingLock(companyId,lockedThrough,reason) VALUES(1,'2026-01-31','t')").run();
  const before = db.prepare('SELECT id,date,sum,clientName,notes FROM BankTransaction ORDER BY id').all();
  const { changes } = await (await applyRoute.POST(request('POST', {}))).json();
  assert.deepEqual(changes.map(c => c.id).sort((a, b) => a - b), [wage, shop, hand, linked]);
  assert.equal(entry(wage), '4430/2710 40', 'a preview changes nothing');
  assert.equal((await (await applyRoute.POST(request('POST', { commit: true }))).json()).applied, 4);
  assert.deepEqual([wage, shop, file, locked, hand, linked].map(entry), ['4480/2711 40', '4430/2711 59', '4430/2710 41', '4430/2710 42', '4493/2711 43', '4430/2711 44']);
  assert.deepEqual(db.prepare('SELECT id,date,sum,clientName,notes FROM BankTransaction ORDER BY id').all(), before);
  assert.deepEqual((await (await applyRoute.POST(request('POST', {}))).json()).changes, []);
  // a classified payment is not offered for invoices and cannot pay one
  assert.ok(!pay.unallocatedTransactions(db, 1).some(t => t.id === wage));
  const other = Number(db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat) VALUES(1,'P2','2026-11-16','V P',40,0,40)").run().lastInsertRowid);
  assert.throws(() => pay.allocatePayment(db, 1, { bankTransactionId: wage, kind: 'PURCHASE', documentId: other, amount: 40 }), e => e.status === 409);
  // editing: the field is kept when not sent, validated when sent, refused on a linked row
  const put = (id, extra) => bankRoute.PUT(request('PUT', { date: '2026-11-16', sum: -40, clientName: 'V P', notes: 'n', correspondenceAccountCode: '2711', accountingBankInternalName: IBAN, ...extra }), { params: Promise.resolve({ id: String(id) }) });
  assert.equal((await put(wage, {})).status, 200); assert.equal(entry(wage), '4480/2711 40');
  assert.equal((await put(wage, { sum: 40, counterAccount: '4480' })).status, 200); assert.equal(entry(wage), '2711/2410 40', 'a changed direction drops the old account');
  assert.equal((await put(wage, { counterAccount: '4480' })).status, 200); assert.equal(entry(wage), '4480/2711 40');
  assert.equal((await put(wage, { counterAccount: '9999' })).status, 400);
  assert.equal((await put(wage, { counterAccount: '' })).status, 200); assert.equal(entry(wage), '4430/2711 40');
  assert.equal((await put(linked, { sum: -44, counterAccount: '4480' })).status, 409);
});

test('rules are saved per company as an ordered list and validated', async () => {
  const save = rules => rulesRoute.PUT(request('PUT', { rules }));
  const rule = { direction: 'OUT', party: 'ikea', details: '', account: '6118', active: true };
  assert.equal((await save([{ ...rule, party: ' ; ' }])).status, 400, 'a rule that fits everything is refused');
  assert.equal((await save([{ ...rule, account: '9999' }])).status, 400);
  assert.equal((await save([rule, { ...rule, account: '4480' }])).status, 200);
  const classify = company => R.bankClassifier(db, company)({ sum: -1, clientName: 'IKEA STORE', notes: '' });
  assert.equal(classify(1), '6118'); assert.equal(classify(2), null);
  assert.equal((await save([{ ...rule, active: false }])).status, 200); assert.equal(classify(1), null);
  assert.equal((await save([])).status, 200); assert.equal(R.listBankRules(db, 1).length, 0, 'deleted standard rules do not return');
  assert.ok(R.listBankRules(db, 2).length > 5);
});

test('a company package carries the rules and the second account', () => {
  const pkg = require('../src/lib/company-package.ts');
  R.saveBankRules(db, 1, [{ direction: 'OUT', party: 'ikea', details: '', account: '6118', active: true }]);
  const row = add(-7, 'Z', 'n'); db.prepare("UPDATE BankTransaction SET counterAccount='4480' WHERE id=?").run(row);
  const res = pkg.importCompanyPackage(db, JSON.parse(JSON.stringify(pkg.exportCompany(db, 1))), { commit: true, name: 'Copy', allowDuplicateCode: true });
  assert.ok(res.committed, JSON.stringify(res.problems));
  assert.deepEqual(R.listBankRules(db, res.companyId).map(r => [r.party, r.account]), [['ikea', '6118']]);
  const copy = db.prepare("SELECT id FROM BankTransaction WHERE companyId=? AND sum=-7").get(res.companyId);
  assert.equal(entry(copy.id), '4480/2710 7');
});

test('proof marks of bank rows', () => {
  const { bankProof } = require('../src/lib/bank-proof.ts');
  const of = (sum, clientName, extra = {}) => bankProof({ sum, clientName, ...extra });
  assert.equal(of(-59.98, 'IKEA'), 'MISSING'); assert.equal(of(500, 'UAB P'), 'MISSING');
  assert.equal(of(-59.98, 'IKEA', { allocated: 59.98 }), 'DOC'); assert.equal(of(-59.98, 'IKEA', { allocated: 20 }), 'PART');
  assert.equal(of(-0.3, 'X', { allocated: 0.1 + 0.2 }), 'DOC');
  for (const counterAccount of ['4480', '4481', '4482', '44943', '273', '272']) assert.equal(of(-10, 'X', { counterAccount }), 'TYPE');
  assert.equal(of(25, 'Google', { counterAccount: '4430' }), 'TYPE', 'a returned card purchase');
  assert.equal(of(-2, 'Swedbank', { counterAccount: '6118' }), 'TYPE');
  assert.equal(of(-2, 'IKEA', { counterAccount: '6118' }), 'MISSING', 'an expense account does not replace the receipt');
  assert.equal(of(-2, 'Sebastijonas', { counterAccount: '6118' }), 'MISSING');
  assert.equal(of(-2, 'IKEA', { counterAccount: '4430' }), 'MISSING');
  assert.equal(of(-2, 'X', { externalId: 5 }), 'OLD');
});

test('one payment that names several invoices, also ones taken over as paid', () => {
  db.prepare('DELETE FROM AccountingLock').run(); db.prepare('DELETE FROM PaymentAllocation').run(); reset();
  const sale = (number, sum, status = 'Apmokėta') => Number(db.prepare("INSERT INTO Sale(companyId,series,number,saleDate,clientName,sumWithoutVat,vat,sumWithVat,statusName,createdAt) VALUES(1,'PARD',?,'2026-09-15','Centras, VšĮ',?,0,?,?,'2020-01-01 00:00:00')").run(number, sum, sum, status).lastInsertRowid);
  const a = sale('000610', 160), b = sale('000611', 115.08), c = sale('000612', 160); sale('000616', 50);
  const both = add(275.08, 'Viešoji įstaiga Centras', 'Apmokėta 2026-09-15,  PARD000610, 2026-09-15,  PARD000611, sąsk.faktūra Nr.000610)');
  const bare = add(160, 'Viešoji įstaiga Centras', 'Apmokėta 2026-10-13,  000612, Nr.000612');
  add(49, 'Viešoji įstaiga Centras', 'PARD000616'); add(50, 'X', 'suma 000616.50');
  const found = pay.suggestMatches(db, 1).filter(s => s.kind === 'SALE');
  assert.deepEqual(found.map(s => [s.bankTransactionId, s.documentId, s.amount, s.confidence]), [[both, a, 160, 'high'], [both, b, 115.08, 'high'], [bare, c, 160, 'high']]);
  const ledger = () => JSON.stringify(db.prepare('SELECT debitAccount,creditAccount,amount,sourceType,sourceId FROM GeneralEntry ORDER BY id').all());
  const before = ledger();
  for (const s of found) pay.allocatePayment(db, 1, s);
  assert.equal(ledger(), before, 'linking does not post anything');
  assert.deepEqual(pay.suggestMatches(db, 1).filter(s => s.kind === 'SALE'), []);
  assert.ok(!pay.unallocatedTransactions(db, 1).some(t => t.id === both || t.id === bare));
});

test('linked documents of a bank row open the invoice PDF, the uploaded original or the purchase card', () => {
  const { bankRows } = require('../src/lib/bank-list.ts');
  db.prepare('DELETE FROM PaymentAllocation').run(); reset();
  const sale = n => Number(db.prepare("INSERT INTO Sale(companyId,series,number,saleDate,clientName,sumWithoutVat,vat,sumWithVat) VALUES(1,'L',?,'2026-11-16','C',10,0,10)").run(n).lastInsertRowid);
  const purchase = n => Number(db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat) VALUES(1,?,'2026-11-16','S',10,0,10)").run(n).lastInsertRowid);
  const s1 = sale('1'), s2 = sale('2'), withFile = purchase('F1'), without = purchase('F2');
  const doc = Number(db.prepare("INSERT INTO PurchaseDocument(companyId,purchaseId,fileName,mimeType,size,sha256,storagePath,source,receivedAt,status,createdAt) VALUES(1,?,'a.pdf','application/pdf',1,'x','x','UPLOAD','2026-11-16','CONFIRMED','2026-11-16')").run(withFile).lastInsertRowid);
  const income = add(20, 'C', 'n'), paid1 = add(-10, 'S', 'n'), paid2 = add(-10, 'S', 'n'), none = add(-3, 'S', 'n');
  const link = (bankTransactionId, kind, documentId) => pay.allocatePayment(db, 1, { bankTransactionId, kind, documentId, amount: 10 });
  link(income, 'SALE', s1); link(income, 'SALE', s2); link(paid1, 'PURCHASE', withFile); link(paid2, 'PURCHASE', without);
  const rows = new Map(bankRows(db, 1).map(r => [r.id, r]));
  assert.deepEqual(rows.get(income).documents, [{ label: 'L 1', href: `/api/invoices/${s1}/pdf` }, { label: 'L 2', href: `/api/invoices/${s2}/pdf` }]);
  assert.equal(rows.get(income).allocated, 20);
  assert.deepEqual(rows.get(paid1).documents, [{ label: 'F1', href: `/api/purchase-documents/${doc}/file` }]);
  assert.deepEqual(rows.get(paid2).documents, [{ label: 'F2', href: `/purchases?from=2026-11-16&to=2026-11-16&open=${without}` }]);
  assert.deepEqual([rows.get(none).allocated, rows.get(none).documents], [0, []]);
  assert.deepEqual(bankRows(db, 2), []);
});

test('person fund: the debt accumulates on the account of the person, the transfer closes it', async () => {
  const F = require('../src/lib/person-fund.ts'), M = require('../src/lib/bank-matching.ts'), rec = require('../src/lib/purchase-recognition.ts');
  const route = require('../src/app/api/purchases/unreimbursed/route.ts'), reconciliation = require('../src/app/api/reconciliation/route.ts');
  reset(); db.prepare('DELETE FROM AccountingLock').run();
  db.prepare("INSERT OR IGNORE INTO ChartOfAccount(code,name) VALUES('24450','Atskaitingas asmuo Vardas Pavardė'),('63001','Kuras')").run();
  const ledger = id => db.prepare("SELECT debitAccount d,creditAccount c,amount a FROM GeneralEntry WHERE sourceType='PURCHASE' AND sourceId=? ORDER BY id").all(id).map(r => `${r.d}/${r.c} ${r.a}`);
  const balance = a => db.prepare('SELECT ROUND(COALESCE(SUM(CASE WHEN creditAccount=@a THEN amount ELSE -amount END),0),2) b FROM GeneralEntry WHERE companyId=1 AND (creditAccount=@a OR debitAccount=@a)').get({ a }).b + 0;
  const buy = (number, net, vat, date = '2026-11-10') => Number(db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,clientName,clientCode,sumWithoutVat,vat,sumWithVat,debitAccount) VALUES(1,?,?,'UAB Degalinė','777',?,?,?,'63001')").run(number, date, net, vat, Math.round((net + vat) * 100) / 100).lastInsertRowid);
  const pays = (id, over = {}) => rec.writePurchaseExtras(db, 1, id, { paidBy: 'PERSON', paidByName: 'Vardas Pavardė', reimbursedAt: null, evidenceType: 'RECEIPT', paymentMethod: 'CARD', cardLast4: null, cashRegisterNo: null, receiptNo: null, documentTime: null, ...over });

  const a = buy('F-1', 33.4, 7.02), b = buy('F-2', 10, 2.1);
  const supplier = balance('4430');
  assert.equal(balance('24450'), 0);
  pays(a); pays(b);
  assert.deepEqual(ledger(a), ['63001/4430 33.4', '2444/4430 7.02', '4430/24450 40.42'], 'the expense stays on its own account');
  assert.equal(balance('24450'), 52.52); assert.equal(balance('4430'), Math.round((supplier - 52.52) * 100) / 100);
  assert.deepEqual(F.personFunds(db, 1).people, [{ name: 'Vardas Pavardė', owed: 52.52, account: '24450', balance: 52.52 }]);
  assert.ok(!pay.openDocuments(db, 1).some(d => d.kind === 'PURCHASE' && [a, b].includes(d.id)), 'nothing is owed to the supplier');
  const statement = await (await reconciliation.GET(new Request('http://localhost:3000/api/reconciliation?clientCode=777&clientName=UAB%20Degalin%C4%97&asOfDate=2026-12-31'))).json();
  assert.equal(Math.round(statement.finalBalance * 100), 0); assert.equal(statement.rows.length, 4);

  // the payer changes: the posting follows
  pays(b, { paidBy: 'COMPANY', paidByName: null }); assert.deepEqual(ledger(b), ['63001/4430 10', '2444/4430 2.1']);
  pays(b, { paidByName: 'Kitas Žmogus' }); assert.equal(ledger(b).length, 2, 'no account of that person');
  pays(b); assert.equal(ledger(b).length, 3);

  // the rule puts the transfer on the same account, and linking it closes the debt
  F.addFundRules(db, 1); F.addFundRules(db, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM BankRule WHERE companyId=1 AND account='24450'").get().n, 1);
  const classify = R.bankClassifier(db, 1);
  assert.equal(classify({ sum: -52.52, clientName: 'VARDAS PAVARDĖ', notes: 'Išlaidų kompensacija' }), '24450');
  assert.notEqual(classify({ sum: -52.52, clientName: 'Vardas Pavardė', notes: 'Atlyginimas' }), '24450');
  // own money of an MB member is a contribution; other companies get no such rule
  db.prepare("INSERT OR IGNORE INTO ChartOfAccount(code,name) VALUES('308','Savininkų įnašai')").run();
  const companyName = db.prepare('SELECT name FROM Company WHERE id=1').get().name, rename = n => db.prepare('UPDATE Company SET name=? WHERE id=1').run(n);
  const incoming = () => R.bankClassifier(db, 1)({ sum: 138, clientName: 'VARDAS PAVARDĖ', notes: 'Graza' });
  rename('UAB Bandymas'); F.addContributionRules(db, 1); assert.equal(incoming(), null);
  rename('MB BANDYMAS'); F.addContributionRules(db, 1); F.addContributionRules(db, 1); assert.equal(incoming(), '308');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM BankRule WHERE companyId=1 AND account='308'").get().n, 1);
  assert.equal(R.bankClassifier(db, 1)({ sum: -52.52, clientName: 'VARDAS PAVARDĖ', notes: 'Išlaidų kompensacija' }), '24450');
  const own = add(138, 'VARDAS PAVARDĖ', 'Graza', undefined, '2026-11-19'); db.prepare('UPDATE BankTransaction SET counterAccount=? WHERE id=?').run(incoming(), own);
  assert.equal(entry(own), '2710/308 138'); db.prepare('DELETE FROM BankTransaction WHERE id=?').run(own); rename(companyName);
  const line = add(-52.52, 'Vardas Pavardė', 'Pervedimas', undefined, '2026-11-20');
  assert.equal(entry(line), '4430/2710 52.52');
  const [s] = M.reimbursementSuggestions(db, 1); assert.deepEqual(s.purchaseIds, [a, b]);
  assert.throws(() => pay.allocatePayment(db, 1, { bankTransactionId: line, kind: 'PURCHASE', documentId: a, amount: 40.42 }), e => e.status === 409);
  M.linkReimbursement(db, 1, line, s.purchaseIds);
  assert.equal(entry(line), '24450/2710 52.52'); assert.equal(balance('24450'), 0);
  assert.deepEqual(F.personFunds(db, 1).people, []);
  const shown = require('../src/lib/bank-list.ts').bankRows(db, 1).find(r => r.id === line); assert.equal(shown.allocated, 52.52); assert.equal(shown.documents.length, 2);
  pays(a, { reimbursedAt: '2026-11-20' }); assert.equal(ledger(a).length, 3, 'saving a repaid purchase keeps its posting');
  db.prepare('DELETE FROM BankTransaction WHERE id=?').run(line);
  assert.equal(F.personFunds(db, 1).people[0].owed, 52.52, 'a deleted transfer repays nothing'); assert.equal(balance('24450'), 52.52);

  // purchases entered before the account existed are posted only by a person; a company payment of the same amount is shown
  const old = buy('F-3', 50, 10.5); db.prepare("UPDATE Purchase SET paidBy='PERSON',paidByName='Vardas Pavardė' WHERE id=?").run(old);
  assert.equal(ledger(old).length, 2);
  add(-60.5, 'DEGALINE', 'PIRKINYS', undefined, '2026-11-11');
  assert.equal(F.personFunds(db, 1).purchases.find(p => p.id === old).bankDate, '2026-11-11');
  const post = async body => { const r = await route.POST(request('POST', body)); return [r.status, await r.json()]; };
  assert.equal((await post({ person: 'Vardas Pavardė', account: '2711', ids: [old] }))[0], 400);
  assert.equal((await post({ person: 'Kitas Žmogus', account: '24450', ids: [old] }))[0], 409);
  const [status, data] = await post({ person: 'Vardas Pavardė', account: '24450', ids: [old] });
  assert.equal(status, 200); assert.equal(data.people[0].balance, 113.02); assert.equal(ledger(old).length, 3);
});

test('a period is loaded once; when the bank refuses it, what it has is taken', async () => {
  reset();
  const id = await connect(1, mockFetch());
  db.prepare("UPDATE BankApiAccount SET enabled=1,syncFrom='2026-11-01',lastBookingDate='2026-11-30',lastSyncedAt='x' WHERE id=?").run(id);
  const state = () => db.prepare('SELECT syncFrom,lastBookingDate,lastSyncedAt,lastError FROM BankApiAccount WHERE id=?').get(id), before = state();
  const row = (ref, date) => tx({ ref, amount: '5.00', dir: 'DBIT', date, creditor: 'Shop ' + ref, info: [ref] });
  const bank = refuse => { const calls = []; const fn = async url => { const q = Object.fromEntries(new URL(url).searchParams); calls.push(q); const wrong = refuse && q.strategy !== 'longest';
    return { ok: !wrong, status: wrong ? 422 : 200, text: async () => JSON.stringify(wrong ? { code: 422, error: 'WRONG_TRANSACTIONS_PERIOD', message: 'Wrong transactions period requested' } : { transactions: refuse ? [row('p2', '2026-09-10'), row('p3', '2026-10-20')] : [row('p1', '2026-09-08')], continuation_key: null }) }; }; fn.calls = calls; return fn; };
  const dates = () => db.prepare('SELECT date FROM BankTransaction ORDER BY date').all().map(r => r.date);
  const ok = bank(false); const a = await bankApi.syncAccount(db, 1, id, { now: NOW, fetch: ok, period: { from: '2026-09-06', to: '2026-09-30' } });
  assert.deepEqual([a.ok, a.inserted, a.availableFrom, ok.calls], [true, 1, undefined, [{ date_from: '2026-09-06', date_to: '2026-09-30' }]]);
  const old = bank(true); const b = await bankApi.syncAccount(db, 1, id, { now: NOW, fetch: old, period: { from: '2025-01-01', to: '2026-09-30' } });
  assert.deepEqual([b.ok, b.inserted, b.availableFrom], [true, 1, '2026-09-10']); assert.deepEqual(old.calls[1], { date_from: '2025-01-01', strategy: 'longest' });
  assert.deepEqual(dates(), ['2026-09-08', '2026-09-10'], 'nothing after the end of the period');
  assert.deepEqual(state(), before, 'the regular synchronization is not touched');
  // a start date that is too early no longer stops the regular synchronization
  db.prepare("UPDATE BankApiAccount SET syncFrom='2025-09-05',lastBookingDate=NULL WHERE id=?").run(id);
  const c = await bankApi.syncAccount(db, 1, id, { now: NOW, fetch: bank(true) });
  assert.deepEqual([c.ok, c.inserted, c.duplicates, state().lastError, state().lastBookingDate], [true, 1, 1, null, '2026-10-20']);
  const syncRoute = require('../src/app/api/bank/connect/[provider]/sync/route.ts');
  for (const body of [{ from: '2026-10-01' }, { from: '2026-10-02', to: '2026-10-01' }, { from: 'x', to: 'y' }]) assert.equal((await syncRoute.POST(request('POST', body), EB)).status, 400);
});

test('a statement file is posted like synchronized rows and never doubles them', async () => {
  reset(); db.prepare('DELETE FROM AccountingLock').run();
  await connect(1, mockFetch());
  const route = require('../src/app/api/bank/import/route.ts');
  R.saveBankRules(db, 1, [{ direction: 'OUT', party: 'socialinio draudimo', details: '252', account: '4482', active: true }]);
  const synced = add(-59, 'IKEA', 'PIRKINYS', undefined, '2026-09-15');
  const csv = ['Data;Gavėjas;Paskirtis;Suma', '2026-01-12;' + SODRA + ';252;-18,08', '2026-01-13;UAB Pirkėjas;PARD000590;160,00', '2026-09-15;IKEA STORE;PIRKINYS;-59,00'].join('\n');
  const post = async body => { const r = await route.POST(request('POST', { csv, account: IBAN, ...body })); return [r.status, await r.json()]; };
  const [, preview] = await post({}); assert.deepEqual([preview.new, preview.overlap], [3, 1]);
  const [status, done] = await post({ commit: true }); assert.deepEqual([status, done.inserted], [200, 2]);
  const rows = db.prepare("SELECT id FROM BankTransaction WHERE id<>? ORDER BY date").all(synced);
  assert.deepEqual(rows.map(r => entry(r.id)), ['4482/2711 18.08', '2711/2410 160']);
  assert.equal((await post({ commit: true }))[1].inserted, 0, 'the same file again');
});

test('the CSV of the Swedbank internet bank: no header, balances, codes in the name field', async () => {
  reset();
  await connect(1, mockFetch());
  const { parseSwedbankCsv: parse, looksLikeSwedbankCsv: looks } = require('../src/lib/bank-swedbank-csv.ts'), route = require('../src/app/api/bank/import/route.ts');
  const line = (type, date, party, details, amount, side, ref = '', code = '') => [IBAN, type, date, party, details, amount, 'EUR', side, ref, 'MK', code, ''].map(v => `"${v}"`).join(',');
  const body = [
    line('10', '2026-01-01', '', 'Opening balance', '100.00', 'K'),
    line('20', '2026-01-05', 'UAB ""PIRKĖJAS"" | 301 | LT1 | 73000 | LT000000000000000018', 'PARD000593/ / / / ', '300.00', 'K', 'R1'),
    line('20', '2026-01-06', SODRA + ' | 300000099 | 73000 | LT000000000000000026', '/ / / / ', '18.08', 'D', 'R2', '252'),
    line('20', '2026-01-06', '', 'MP banko mokestis/ / / / ', '0.41', 'D', 'R2'),
    line('20', '2026-01-07', '', 'PIRKINYS 535550******0000 2026.01.05 64.36 EUR (123456) degaline.lt 01100 Vilnius/ / / / ', '64.36', 'D', 'R3'),
    line('82', '2026-01-31', '', 'Turnover', '300.00', 'K'), line('82', '2026-01-31', '', 'Turnover', '82.85', 'D'),
    line('86', '2026-01-31', '', 'Closing balance', '317.15', 'K')];
  const csv = body.join('\r\n') + '\r\n';
  assert.equal(looks(csv), true); assert.equal(looks('Data;Suma\n2026-01-01;5'), false);
  const r = parse(csv, 1);
  assert.deepEqual([r.errors, r.warnings, r.statements[0].reconciled, r.statements[0].entries], [[], [], true, 4]);
  assert.deepEqual(r.rows.map(x => [x.date, x.sum, x.clientName, x.details, x.reference, x.counterIban]), [
    ['2026-01-05', 300, 'UAB "PIRKĖJAS"', 'PARD000593', 'R1', 'LT000000000000000018'], ['2026-01-06', -18.08, SODRA, '252', 'R2', 'LT000000000000000026'],
    ['2026-01-06', -0.41, '', 'MP banko mokestis', 'R2', undefined], ['2026-01-07', -64.36, '', 'PIRKINYS 535550******0000 2026.01.05 64.36 EUR (123456) degaline.lt 01100 Vilnius', 'R3', undefined]]);
  assert.deepEqual(parse('"Account","Type","Date"\n' + csv, 1).rows, r.rows.map(x => ({ ...x, line: x.line + 1 })), 'a header line is allowed');
  assert.match(parse(body.filter((_, i) => i !== 2).join('\n'), 1).errors[0], /nelygu pabaigos likučiui/);
  assert.match(parse(csv.replace('"EUR"', '"USD"'), 1).errors[0], /valiuta USD/); assert.ok(parse(csv + 'garbage', 1).errors.length);
  const post = async () => (await route.POST(request('POST', { csv, commit: true, account: 'Bank' }))).json();
  const done = await post(); assert.deepEqual([done.format, done.inserted], ['swedbank', 4]);
  assert.deepEqual(db.prepare('SELECT clientName n, correspondenceAccountCode k, accountingBankInternalName a FROM BankTransaction ORDER BY id').all().map(x => [x.n, x.k, x.a]), [['UAB "PIRKĖJAS"', '2711', IBAN], [SODRA, '2711', IBAN], ['Swedbank', '2711', IBAN], ['degaline.lt', '2711', IBAN]]);
  assert.equal((await post()).inserted, 0);
});
