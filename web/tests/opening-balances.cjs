const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-opening-'));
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
const ob = require('../src/lib/opening-balances.ts');
const { computeBalance, balanceNet } = require('../src/lib/financial-statements-calc.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'MB Testas', '111111111', 'EUR', 0, datetime('now'), datetime('now')), (2, 'Kita', '2', 'EUR', 0, datetime('now'), datetime('now'))").run();
for (const [code, name] of [['2410', 'Pirkėjų skolos'], ['2711', 'Bankas'], ['4430', 'Skolos tiekėjams'], ['3010', 'Kapitalas'], ['390', 'Suvestinės sąskaitos'], ['1210', 'Pastatai']]) db.prepare('INSERT OR IGNORE INTO ChartOfAccount(code, name) VALUES (?, ?)').run(code, name);
db.prepare("INSERT INTO Client(id, companyId, name, createdAt, updatedAt) VALUES (5, 1, 'UAB Pirkėjas', datetime('now'), datetime('now')), (6, 2, 'UAB Pirkėjas', datetime('now'), datetime('now'))").run();
const entries = () => db.prepare("SELECT date, debitAccount d, creditAccount c, amount, clientId, clientName FROM GeneralEntry WHERE companyId=1 AND sourceType='OPENING' ORDER BY id").all();
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };

test('parse: tab, semicolon and comma separated text with decimal commas, a header line and a counterparty', () => {
  const p = ob.parseOpeningText('Sąskaita\tDebetas\tKreditas\n2410\t1 200,50\t\tUAB Pirkėjas\n4430;;800,5;UAB Tiekėjas\n2711,5000,\n\nabc;1;2\n3010;x;1');
  assert.deepEqual(p.lines, [
    { account: '2410', debit: 1200.5, credit: 0, clientName: 'UAB Pirkėjas' },
    { account: '4430', debit: 0, credit: 800.5, clientName: 'UAB Tiekėjas' },
    { account: '2711', debit: 5000, credit: 0, clientName: null },
  ]);
  assert.equal(p.errors.length, 2);
});

test('saving posts each balance against 390 on the date, links a counterparty by its name, and the balance sheet balances', () => {
  const s = ob.saveOpening(db, 1, { date: '2026-01-01', lines: [
    { account: '2410', debit: '1200,50', credit: '', clientName: 'UAB Pirkėjas' },
    { account: '2711', debit: 5000 },
    { account: '4430', credit: 800.5, clientName: 'UAB Tiekėjas' },
    { account: '3010', credit: 5400 },
    { account: '1210', debit: 0, credit: 0 },
  ] });
  assert.equal(s.date, '2026-01-01'); assert.equal(s.lines.length, 4);
  assert.deepEqual(entries().map(e => [e.date, e.d, e.c, e.amount, e.clientId, e.clientName]), [
    ['2026-01-01', '2410', '390', 1200.5, 5, 'UAB Pirkėjas'],
    ['2026-01-01', '2711', '390', 5000, null, null],
    ['2026-01-01', '390', '4430', 800.5, null, 'UAB Tiekėjas'],
    ['2026-01-01', '390', '3010', 5400, null, null],
  ]);
  assert.deepEqual(ob.openingDebts(db, 1, '2026-12-31', 5, 'UAB Pirkėjas').map(o => [o.debitAccount, o.creditAccount, o.amount]), [['2410', '390', 1200.5]], 'the reconciliation act of the customer starts from its opening debt');
  assert.deepEqual(ob.openingDebts(db, 1, '2026-12-31', null, 'UAB Tiekėjas').map(o => [o.debitAccount, o.creditAccount, o.amount]), [['390', '4430', 800.5]]);
  assert.deepEqual(ob.openingDebts(db, 1, '2025-12-31', 5, null), [], 'not before the opening date');
  assert.deepEqual(ob.openingDebts(db, 2, '2026-12-31', 6, 'UAB Pirkėjas'), [], 'other company');
  const rows = db.prepare('SELECT * FROM GeneralEntry WHERE companyId=1').all();
  const net = balanceNet(rows);
  assert.equal(Math.round((net.get ? net.get('390') || 0 : net['390'] || 0) * 100), 0, '390 has no balance');
  assert.ok(computeBalance(net, c => c).isBalanced);
  assert.deepEqual(ob.openingState(db, 1).lines.map(l => [l.account, l.debit, l.credit]), [['2410', 1200.5, 0], ['2711', 5000, 0], ['4430', 0, 800.5], ['3010', 0, 5400]]);
});

test('saving again replaces the whole set; unbalanced, unknown account, 390, both sides and a foreign client are refused with the line', () => {
  ob.saveOpening(db, 1, { date: '2026-02-01', lines: [{ account: '2711', debit: 10 }, { account: '3010', credit: 10 }] });
  assert.deepEqual(entries().map(e => [e.date, e.amount]), [['2026-02-01', 10], ['2026-02-01', 10]]);
  assert.match(refusal(() => ob.saveOpening(db, 1, { date: '2026-02-01', lines: [{ account: '2711', debit: 10 }, { account: '3010', credit: 9 }] })).message, /nelygus/);
  for (const [line, bad] of [[2, { account: '9999', debit: 1 }], [2, { account: '390', debit: 1 }], [2, { account: '2410', debit: 1, credit: 1 }], [2, { account: '2410', debit: 1, clientId: 6 }], [2, { account: '2410', debit: -1 }]]) {
    const e = refusal(() => ob.saveOpening(db, 1, { date: '2026-02-01', lines: [{ account: '3010', credit: 1 }, bad] }));
    assert.ok(e instanceof ob.OpeningLineError, JSON.stringify(bad)); assert.equal(e.line, line);
  }
  assert.equal(refusal(() => ob.saveOpening(db, 1, { date: '2026-02-30', lines: [{ account: '2711', debit: 1 }] })).status, 400);
  assert.equal(refusal(() => ob.saveOpening(db, 1, { date: '2026-02-01', lines: [] })).status, 400);
  assert.equal(entries().length, 2, 'a refused save keeps the previous set');
});

test('entries before the date are counted; clearing removes the set; a locked period refuses', () => {
  db.prepare("INSERT INTO GeneralEntry(companyId, date, debitAccount, creditAccount, amount, sourceType, createdAt) VALUES (1, '2025-12-15', '2711', '3010', 1, 'MANUAL', datetime('now'))").run();
  assert.equal(ob.entriesBefore(db, 1, '2026-02-01'), 1);
  assert.equal(ob.entriesBefore(db, 1, '2025-12-01'), 0);
  assert.equal(ob.openingState(db, 1).firstEntryDate, '2025-12-15');
  db.prepare("INSERT INTO AccountingLock(companyId, lockedThrough, reason) VALUES (1, '2026-03-31', 'test')").run();
  assert.equal(ob.openingState(db, 1).locked, true);
  assert.ok(refusal(() => ob.clearOpening(db, 1)));
  db.prepare('DELETE FROM AccountingLock WHERE companyId=1').run();
  assert.equal(ob.clearOpening(db, 1).lines.length, 0);
  assert.equal(refusal(() => ob.clearOpening(db, 1)).status, 404);
});
