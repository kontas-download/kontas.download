const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const env = require('./helpers/recognition-env.cjs')('erp-foreign-bank-');
const { db, rec, src, CODE, extractedDoc, extracted, good } = env;
const bm = src('bank-matching.ts');
const { bankRows } = src('bank-list.ts');
after(() => { db.close(); fs.rmSync(env.temp, { recursive: true, force: true }); });

const doc = (over = {}) => ({ kind: 'purchase', id: 1, label: 'FX-1', date: '2026-10-20', gross: 121, supplierName: 'Foreign Tool', supplierCode: '', cardLast4: '4321', foreign: { currency: 'USD', gross: 145.2 }, ...over });
const line = (over = {}) => ({ id: 1, date: '2026-10-23', sum: -125.5, clientName: 'FRGNTOOLXY', clientCode: '', number: '', notes: 'PIRKINYS 400000******4321 2026.10.20 145.20 USD VALIUTOS KURSAS 1.15', allocated: 0, ...over });

test('card text parser: date, amount, currency; tolerant amounts; null without foreign currency', () => {
  assert.deepEqual(bm.parseForeignCardAmount('PIRKINYS 1 2026.11.24 21.20 USD VALIUTOS'), { date: '2026-11-24', amount: 21.2, currency: 'USD' });
  assert.equal(bm.parseForeignCardAmount('x 2026.11.20 10,60 USD kursas').amount, 10.6);
  assert.equal(bm.parseForeignCardAmount('x 2026.11.20 1,234.56 GBP').amount, 1234.56);
  assert.equal(bm.parseForeignCardAmount('x 2026.11.20 1 234,56 GBP').amount, 1234.56);
  assert.equal(bm.parseForeignCardAmount('x 2026.11.20 5 USD').amount, 5);
  assert.equal(bm.parseForeignCardAmount('x 2026.11.20 10.00 EUR'), null);
  assert.equal(bm.parseForeignCardAmount('mokejimas uz paslaugas'), null);
  assert.equal(bm.parseForeignCardAmount(''), null);
});

test('scoring: foreign amount equal in the original currency, EUR plausible, card date used', () => {
  const s = bm.scoreMatch(doc(), line());
  assert.ok(s.reasons.includes('FOREIGN_AMOUNT')); assert.ok(!s.reasons.includes('AMOUNT'));
  assert.equal(s.confidence, 90); assert.equal(s.dayDelta, 0);
  // booking date outside the window, card date inside it
  assert.ok(bm.scoreMatch(doc(), line({ date: '2026-11-05' })));
  assert.equal(bm.scoreMatch(doc(), line({ notes: line().notes.replace('145.20', '145.30') })), null);
  assert.equal(bm.scoreMatch(doc(), line({ notes: line().notes.replace('USD', 'GBP') })), null);
  assert.equal(bm.scoreMatch(doc(), line({ sum: -140 })), null);
  assert.equal(bm.scoreMatch(doc(), line({ sum: -100 })), null);
  assert.equal(bm.scoreMatch(doc({ foreign: null }), line()), null);
  assert.equal(bm.scoreMatch(doc({ foreign: null, gross: 125.5 }), line()).reasons[0], 'AMOUNT');
});

test('supplier without a code: same normalized name is reused, no duplicate; a coded supplier is untouched', async () => {
  const sup = name => ({ name, code: '', vatCode: '', address: '', create: true });
  const make = async (number, name, supplier = { name, code: null, vatCode: null, address: null }) => rec.confirmDocument(1, await extractedDoc(1, extracted({ supplier, number })), 5, good({ number, supplier: sup(name) }));
  const a = await make('NC-1', 'DeepSeek');
  const b = await make('NC-2', '  DEEPSEEK ');
  assert.equal(a.createdSupplier, true); assert.equal(b.createdSupplier, false);
  assert.equal(a.purchase.clientId, b.purchase.clientId);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM Client WHERE companyId=1 AND lower(name)='deepseek'").get().n, 1);
  // other company is separate
  const other = db.prepare("INSERT INTO Client(companyId,name,createdAt,updatedAt) VALUES(2,'Zeta Tool',datetime('now'),datetime('now'))").run();
  const c = await make('NC-3', 'Zeta Tool');
  assert.notEqual(c.purchase.clientId, Number(other.lastInsertRowid));
  // a client with a code is not reused for a codeless document
  db.prepare("INSERT INTO Client(companyId,name,code,createdAt,updatedAt) VALUES(1,'Omega Tool','305555555',datetime('now'),datetime('now'))").run();
  const d = await make('NC-4', 'Omega Tool');
  assert.equal(d.createdSupplier, true);
});

test('linking a foreign-currency card line: allocation = purchase balance, remainder stays and is flagged', async () => {
  const id = await extractedDoc(1, extracted({ currency: 'USD', number: 'FX-1', issueDate: '2026-10-20', supplier: { name: 'Foreign Tool', code: '300000777', vatCode: null, address: null }, lines: [{ name: 'Licencija', quantity: 1, unitPrice: 120, net: 120, vatRate: 21, vat: 25.2, gross: 145.2 }], totals: { net: 120, vat: 25.2, gross: 145.2 } }));
  const out = rec.confirmDocument(1, id, 5, good({ number: 'FX-1', supplier: { name: 'Foreign Tool', code: '300000777', vatCode: '', address: '', create: true }, lines: [{ itemName: 'Licencija', quantity: 1, net: 120, vat: 25.2, gross: 145.2, vatRate: 21, taxCode: CODE }], totals: { net: 120, vat: 25.2, gross: 145.2 }, foreign: { currency: 'USD', rate: 1.2 } }));
  const pid = out.purchase.id;
  assert.equal(out.purchase.sumWithVat, 121);
  db.prepare("UPDATE Purchase SET paymentMethod='CARD', cardLast4='4321' WHERE id=?").run(pid);
  const ins = db.prepare('INSERT INTO BankTransaction(companyId,date,number,clientName,sum,correspondenceAccountCode,accountingBankInternalName,notes) VALUES(1,?,?,?,?,?,?,?)');
  const t = Number(ins.run('2026-10-23', null, 'FRGNTOOLXY', -125.5, '2710', 'Bank', line().notes).lastInsertRowid);
  const sug = bm.purchaseBankSuggestions(db, 1).suggestions.filter(s => s.documentId === pid);
  assert.equal(sug.length, 1); assert.ok(sug[0].reasons.includes('FOREIGN_AMOUNT')); assert.ok(sug[0].confidence >= bm.RELIABLE_CONFIDENCE);
  const res = bm.linkReliable(db, 1);
  assert.equal(res.applied, 1);
  const alloc = db.prepare('SELECT SUM(amount) a FROM PaymentAllocation WHERE bankTransactionId=?').get(t).a;
  assert.equal(alloc, 121);
  const row = bankRows(db, 1).find(r => r.id === t);
  assert.equal(row.foreignRemainder, 4.5);
  // a line fully allocated in EUR carries no note
  const t2 = Number(ins.run('2026-10-24', null, 'X', -10, '2710', 'Bank', 'nieko').lastInsertRowid);
  assert.equal(bankRows(db, 1).find(r => r.id === t2).foreignRemainder, null);
});

test('queue summary carries the document currency', async () => {
  const id = await extractedDoc(1, extracted({ currency: 'usd', number: 'Q-1', supplier: { name: 'Queue Tool', code: null, vatCode: null, address: null } }));
  const eur = await extractedDoc(1, extracted({ number: 'Q-2' }));
  const rows = rec.listDocuments(1);
  const list = Array.isArray(rows) ? rows : rows.items || rows.documents;
  assert.equal(list.find(r => r.id === id).summary.currency, 'USD');
  assert.equal(list.find(r => r.id === eur).summary.currency, 'EUR');
});

test('review form: a supplier without a code is found by its name and its saved rule is applied', async () => {
  const account = db.prepare("SELECT code FROM ChartOfAccount WHERE code LIKE '6%' ORDER BY code DESC").all().map(a => a.code).find(code => { try { src('supplier-rules.ts').normalizeRule(db, 1, { senderPattern: '@x.lt', debitAccount: code }); return true; } catch { return false; } });
  assert.ok(account);
  const supplier = { name: 'Nimbus Tokens', code: null, vatCode: null, address: 'Testville, China' };
  const first = await extractedDoc(1, extracted({ supplier, number: 'RULE-1' }));
  assert.equal(rec.previewDocument(1, first).draft.supplier.clientId ?? null, null, 'unknown name: a new supplier');
  const done = rec.confirmDocument(1, first, 5, { ...good({ number: 'RULE-1', supplier: { name: supplier.name, code: '', vatCode: '', address: '', create: true } }), debitAccount: account, saveRule: true });
  const next = rec.previewDocument(1, await extractedDoc(1, extracted({ supplier: { ...supplier, name: 'NIMBUS  tokens' }, number: 'RULE-2' })));
  assert.equal(next.draft.supplier.clientId, done.purchase.clientId);
  assert.equal(next.draft.debitAccount, account);
  // A document that does print a code is never matched by the name alone.
  const coded = rec.previewDocument(1, await extractedDoc(1, extracted({ supplier: { ...supplier, code: '309999999' }, number: 'RULE-3' })));
  assert.equal(coded.draft.supplier.clientId ?? null, null);
});

test('identical card payments on consecutive days: the payment of the document day is offered first', () => {
  const lines = ['20', '21', '22'].map((d, i) => line({ id: 900 + i, date: '2026-10-24', sum: -125.5, notes: `PIRKINYS 4321 2026.10.${d} 145.20 USD TOOL` }));
  for (const [day, id] of [['20', 900], ['21', 901], ['22', 902]]) assert.equal(bm.rankMatches([doc({ date: '2026-10-' + day })], lines)[0].bankTransactionId, id);
});

test('purchase list carries the total in the document currency, EUR purchases have none', () => {
  const { purchaseListQuery } = src('purchases-period.ts');
  const q = purchaseListQuery(1, null, null);
  const rows = db.prepare(q.sql).all(...q.args);
  const fx = rows.find(r => r.number === 'FX-1');
  assert.deepEqual([fx.sumWithVat, fx.foreignCurrency, fx.foreignGross], [121, 'USD', 145.2]);
  assert.equal(rows.length, db.prepare('SELECT COUNT(*) n FROM Purchase WHERE companyId=1').get().n);
  assert.equal(rows.find(r => r.number === 'NC-1').foreignGross, null);
});
