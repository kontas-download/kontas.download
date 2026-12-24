const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-yearclose-'));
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
const yc = require('../src/lib/year-close.ts');
const { pln204Draft } = require('../src/lib/pln204.ts');
const { computePnl, computeBalance, balanceNet } = require('../src/lib/financial-statements-calc.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'MB Testas', '111111111', 'EUR', 0, datetime('now'), datetime('now'))").run();
const entry = (date, d, c, amount, sourceType = 'MANUAL') => db.prepare("INSERT INTO GeneralEntry (companyId, date, description, debitAccount, creditAccount, amount, sourceType, createdAt) VALUES (1, ?, 'x', ?, ?, ?, ?, datetime('now'))").run(date, d, c, amount, sourceType);
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
const all = () => db.prepare('SELECT * FROM GeneralEntry WHERE companyId=1 ORDER BY id').all();
const net = (rows, code) => rows.reduce((a, e) => a + (e.debitAccount === code ? e.amount : 0) - (e.creditAccount === code ? e.amount : 0), 0);

entry('2025-03-10', '2410', '5000', 10000);
entry('2025-04-10', '6312', '2710', 4000);
entry('2025-05-10', '6304', '4480', 1000.55);
entry('2026-02-01', '2410', '5000', 500);

test('status: profit before tax and the suggested tax come from the ledger and the PLN204 draft', () => {
  const s = yc.yearCloseStatus(db, 1, 2025);
  assert.equal(s.closed, false); assert.equal(s.locked, false);
  assert.equal(s.profitBeforeTax, 4999.45);
  assert.equal(s.cit.suggested, pln204Draft(db, 1, 2025).fields.f55);
  assert.equal(s.cit.posted, 0);
  assert.deepEqual(s.lines.map(l => [l.account, l.balance]), [['5000', -10000], ['6304', 1000.55], ['6312', 4000]]);
});

test('closing posts the tax, zeroes every class 5 and 6 account of the year into 3411 and moves the result to 3421 on 1 January', () => {
  const s = yc.closeYear(db, 1, 2025, { citAmount: 800, transfer: true });
  assert.equal(s.closed, true); assert.equal(s.transferred, true); assert.equal(s.changedAfterClosing, false);
  assert.equal(s.cit.posted, 800); assert.equal(s.netResult, 4199.45);
  const rows = all().filter(e => e.date.startsWith('2025'));
  for (const code of ['5000', '6304', '6312', '6900']) assert.equal(Math.round(net(rows, code) * 100), 0, code);
  assert.equal(Math.round(net(rows, '3411') * 100), -419945, 'profit on 3411 at year end');
  assert.equal(Math.round(net(rows, '4470') * 100), -80000, 'tax liability');
  const transfer = all().filter(e => e.sourceType === 'YEAR_CLOSE_TRANSFER');
  assert.deepEqual(transfer.map(e => [e.date, e.debitAccount, e.creditAccount, e.amount]), [['2026-01-01', '3411', '3421', 4199.45]]);
  assert.ok(db.prepare("SELECT 1 FROM ChartOfAccount WHERE code='3421'").get(), 'missing standard accounts are created');
  assert.equal(refusal(() => yc.closeYear(db, 1, 2025, {})).status, 409, 'closed twice');
});

test('a closed year still shows its income statement and PLN204; the balance sheet stays balanced; the next year is untouched', () => {
  const rows = all();
  const pnl = computePnl(rows.filter(e => e.date.startsWith('2025') && !yc.isClosingEntry(e.sourceType)), c => c, '2025');
  assert.equal(Math.round(pnl.profitBeforeTax * 100), 499945);
  assert.equal(pnl.taxPosted, true); assert.equal(pnl.estimatedTax, 800);
  assert.equal(pln204Draft(db, 1, 2025).fields.f19, 4999);
  const balance = computeBalance(balanceNet(rows.filter(e => e.date <= '2025-12-31')), c => c);
  assert.ok(balance.isBalanced, 'assets = equity + liabilities');
  assert.equal(Math.round(balance.cumulativeNetProfit * 100), 0, 'the result sits in equity (34), not in open P&L accounts');
  assert.equal(yc.yearCloseStatus(db, 1, 2026).profitBeforeTax, 500, 'the transfer is not income of the next year');
});

test('an entry added after the closing is reported; undo removes the closing, the transfer and its tax', () => {
  entry('2025-12-20', '6312', '2710', 10);
  assert.equal(yc.yearCloseStatus(db, 1, 2025).changedAfterClosing, true);
  const s = yc.reopenYear(db, 1, 2025);
  assert.equal(s.closed, false); assert.equal(s.cit.posted, 0);
  assert.equal(all().filter(e => ['YEAR_CLOSE', 'YEAR_CLOSE_TRANSFER', 'CIT'].includes(e.sourceType)).length, 0);
  assert.equal(refusal(() => yc.reopenYear(db, 1, 2025)).status, 404);
});

test('a loss closes the other way; a manually posted tax is counted and not posted again; a locked year refuses', () => {
  entry('2024-06-01', '6312', '2710', 300);
  entry('2024-06-02', '2410', '5000', 100);
  entry('2024-12-31', '6900', '4470', 5);
  const before = yc.yearCloseStatus(db, 1, 2024);
  assert.equal(before.cit.posted, 5); assert.equal(before.profitBeforeTax, -200);
  yc.closeYear(db, 1, 2024, { citAmount: 0, transfer: true });
  const t = all().find(e => e.sourceType === 'YEAR_CLOSE_TRANSFER' && e.date === '2025-01-01');
  assert.deepEqual([t.debitAccount, t.creditAccount, t.amount], ['3421', '3411', 205]);
  assert.equal(all().filter(e => e.sourceType === 'CIT' && e.date.startsWith('2024')).length, 0);
  yc.reopenYear(db, 1, 2024);
  assert.equal(all().filter(e => e.debitAccount === '6900' && e.date.startsWith('2024')).length, 1, 'the manual tax entry stays');
  db.prepare("INSERT INTO AccountingLock(companyId, lockedThrough, reason) VALUES (1, '2024-12-31', 'test')").run();
  assert.equal(refusal(() => yc.closeYear(db, 1, 2024, {})).status, 409);
  assert.equal(yc.yearCloseStatus(db, 1, 2024).locked, true);
  assert.equal(refusal(() => yc.closeYear(db, 1, 2025, { citAmount: -1 })).status, 400);
  assert.equal(refusal(() => yc.yearCloseStatus(db, 1, 'x')).status, 400);
  assert.equal(refusal(() => yc.closeYear(db, 1, 2023, {})).status, 409, 'nothing to close');
});
