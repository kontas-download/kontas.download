const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const env = require('./helpers/recognition-env.cjs')('erp-bank-remainder-');
const { db, src } = env;
const { bankRows } = src('bank-list.ts');
const { bookRemainder, clearRemainder } = src('bank-remainder.ts');
const { exchangeFee } = src('bank-remainder-split.ts');
const { bankProof } = src('bank-proof.ts');
const pay = src('payments.ts');
after(() => { db.close(); fs.rmSync(env.temp, { recursive: true, force: true }); });
for (const [code, name] of [['6118', 'Kitos sąnaudos'], ['6803', 'Neigiama kursų įtaka'], ['5803', 'Teigiama kursų įtaka']]) db.prepare('INSERT INTO ChartOfAccount(code,name) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM ChartOfAccount WHERE code=?)').run(code, name, code);

const NOTES = 'PIRKINYS 1111 2026.10.20 33.00 USD VALIUTOS KURSAS 1.1, VALIUTOS KEITIMO MOK 0.50 EUR (1) TOOL';
let n = 0;
function linked(sum = -30.7, gross = 30, foreign = true) {
  const number = 'RM-' + (++n);
  const p = Number(db.prepare("INSERT INTO Purchase(companyId,series,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat,debitAccount) VALUES(1,'',?,'2026-10-20','Remainder Tool',?,0,?,'6118')").run(number, gross, gross).lastInsertRowid);
  if (foreign) db.prepare("INSERT INTO PurchaseForeignAmount(purchaseId,companyId,currency,rate,rateDate,rateSource,net,vat,gross) VALUES(?,1,'USD',1.1,'2026-10-20','MANUAL',33,0,33)").run(p);
  const t = Number(db.prepare("INSERT INTO BankTransaction(companyId,date,number,clientName,sum,correspondenceAccountCode,accountingBankInternalName,notes) VALUES(1,'2026-10-23',?,'TOOL',?,'2710','Bank',?)").run('B' + n, sum, NOTES).lastInsertRowid);
  const a = pay.allocatePayment(db, 1, { bankTransactionId: t, kind: 'PURCHASE', documentId: p, amount: gross });
  return { p, t, a };
}
const row = t => bankRows(db, 1).find(r => r.id === t);
const entries = t => db.prepare("SELECT date,debitAccount d,creditAccount c,amount a FROM GeneralEntry WHERE companyId=1 AND sourceType='BANK_REMAINDER' AND sourceId=? ORDER BY id").all(t);
const status = fn => { try { fn(); } catch (e) { return e.status ?? e.message; } return null; };
const DEFAULT = { fee: 0.5, feeAccount: '6118' };

test('the exchange fee is read from the bank text', () => {
  assert.equal(exchangeFee(NOTES), 0.5);
  assert.equal(exchangeFee('VALIUTOS KEITIMO MOK. 1,25 EUR'), 1.25);
  assert.equal(exchangeFee('PIRKINYS 2026.10.20 33.00 USD'), 0);
  assert.equal(exchangeFee(null), 0);
});

test('fee and rate loss are booked, the line becomes fully explained and can be undone', () => {
  const { t } = linked();
  assert.equal(row(t).foreignRemainder, 0.7); assert.equal(bankProof(row(t)), 'PART');
  bookRemainder(db, 1, t, DEFAULT);
  assert.deepEqual(entries(t), [{ date: '2026-10-23', d: '6118', c: '4430', a: 0.5 }, { date: '2026-10-23', d: '6803', c: '4430', a: 0.2 }]);
  assert.equal(row(t).foreignRemainder, null); assert.equal(bankProof(row(t)), 'DOC');
  assert.deepEqual(row(t).remainderParts, [{ account: '6118', amount: 0.5 }, { account: '6803', amount: 0.2 }]);
  assert.ok(!pay.unallocatedTransactions(db, 1).some(x => x.id === t));
  assert.equal(status(() => bookRemainder(db, 1, t, DEFAULT)), 409, 'never booked twice');
  const other = linked(-5, 5, false);
  db.prepare('DELETE FROM PaymentAllocation WHERE id=?').run(other.a);
  assert.equal(status(() => pay.allocatePayment(db, 1, { bankTransactionId: t, kind: 'PURCHASE', documentId: other.p, amount: 0.7 })), 409, 'the booked part cannot be linked to another purchase');
  assert.equal(status(() => clearRemainder(db, 2, t)), 404, 'another company');
  clearRemainder(db, 1, t);
  assert.equal(entries(t).length, 0); assert.equal(row(t).foreignRemainder, 0.7);
});

test('a fee above the remainder leaves an exchange gain', () => {
  const { t } = linked(-30.4);
  bookRemainder(db, 1, t, DEFAULT);
  assert.deepEqual(entries(t).map(({ d, c, a }) => [d, c, a]), [['6118', '4430', 0.5], ['4430', '5803', 0.1]]);
  assert.equal(row(t).foreignRemainder, null); assert.equal(row(t).allocated, 30.4);
});

test('wrong input is refused and nothing is booked', () => {
  const { t } = linked();
  for (const input of [{ ...DEFAULT, fee: -1 }, { ...DEFAULT, fee: 0.123 }, { ...DEFAULT, fee: '0.5' }, { ...DEFAULT, feeAccount: '4430' }, { ...DEFAULT, feeAccount: '69999' }, { ...DEFAULT, differenceAccount: '2710' }]) assert.equal(status(() => bookRemainder(db, 1, t, input)), 400);
  assert.equal(entries(t).length, 0);
  assert.equal(status(() => bookRemainder(db, 2, t, DEFAULT)), 404);
  assert.equal(status(() => bookRemainder(db, 1, linked(-30.7, 30, false).t, DEFAULT)), 409, 'a EUR purchase has no currency remainder');
});

test('unlinking, changing or deleting the bank line removes the entries; an unrelated edit does not', () => {
  const a = linked(); bookRemainder(db, 1, a.t, DEFAULT);
  db.prepare("UPDATE BankTransaction SET notes='kita pastaba' WHERE id=?").run(a.t);
  assert.equal(entries(a.t).length, 2);
  db.prepare('UPDATE BankTransaction SET sum=-30.9 WHERE id=?').run(a.t);
  assert.equal(entries(a.t).length, 0); assert.equal(row(a.t).foreignRemainder, 0.9);
  const b = linked(); bookRemainder(db, 1, b.t, DEFAULT);
  db.prepare('DELETE FROM PaymentAllocation WHERE id=?').run(b.a);
  assert.equal(entries(b.t).length, 0);
  const c = linked(); bookRemainder(db, 1, c.t, DEFAULT);
  db.prepare('DELETE FROM BankTransaction WHERE id=?').run(c.t);
  assert.equal(entries(c.t).length, 0);
});

test('a closed period refuses the booking', () => {
  const { t } = linked();
  db.prepare("INSERT INTO AccountingLock(companyId,lockedThrough,reason) VALUES(1,'2026-10-31','test') ON CONFLICT(companyId) DO UPDATE SET lockedThrough='2026-10-31'").run();
  try { assert.match(String(status(() => bookRemainder(db, 1, t, DEFAULT))), /LOCKED/); } finally { db.prepare('UPDATE AccountingLock SET lockedThrough=NULL WHERE companyId=1').run(); }
  assert.equal(entries(t).length, 0);
});
