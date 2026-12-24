const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-fxreval-'));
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
const fx = require('../src/lib/fx-revaluation.ts');
const yc = require('../src/lib/year-close.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'MB Testas', '111111111', 'EUR', 0, datetime('now'), datetime('now'))").run();
// ECB rates are cached: the feed row tells the lookup the period is covered, so nothing is fetched.
db.prepare("INSERT INTO ExchangeRateFeed(feed, fromDate, toDate, fetchedAt) VALUES ('HIST', '2025-01-01', '2026-12-31', '2026-12-31T00:00:00Z')").run();
for (const [date, cur, rate] of [['2025-11-10', 'USD', 1.25], ['2025-12-31', 'USD', 1.0], ['2025-12-31', 'GBP', 0.8]]) db.prepare('INSERT INTO ExchangeRate(date, currency, rate, source) VALUES (?, ?, ?, ?)').run(date, cur, rate, 'ECB');
const noFetch = { fetchText: async () => { throw new Error('must not fetch'); } };

function purchase(id, date, gross, currency, foreignGross, rate, extra = {}) {
  db.prepare("INSERT INTO Purchase (id, companyId, series, number, purchaseDate, clientName, sumWithoutVat, vat, sumWithVat, currencyCode, debitAccount, personAccount, createdAt) VALUES (?, 1, 'INV', ?, ?, 'Foreign Ltd', ?, 0, ?, ?, '6118', ?, datetime('now'))")
    .run(id, String(id), date, gross, gross, currency, extra.personAccount ?? null);
  db.prepare("INSERT INTO PurchaseForeignAmount(purchaseId, companyId, currency, rate, rateDate, rateSource, net, vat, gross) VALUES (?, 1, ?, ?, ?, 'ECB', ?, 0, ?)").run(id, currency, rate, date, foreignGross, foreignGross);
}
purchase(1, '2025-11-10', 800, 'USD', 1000, 1.25);        // 1000 USD booked at 800 €; on 31.12 worth 1000 €: loss 200
purchase(2, '2025-11-10', 400, 'USD', 500, 1.25);         // half paid by 31.12: 250 USD open, booked 200 €, worth 250 €: loss 50
db.prepare("INSERT INTO ManualSettlement(companyId, purchaseId, amount, date, method, createdAt) VALUES (1, 2, 200, '2025-12-01', 'OTHER', datetime('now'))").run();
purchase(3, '2025-11-10', 100, 'GBP', 100, 1.0);          // 100 GBP booked at 100 €; worth 125 €: loss 25
purchase(4, '2025-11-10', 125, 'GBP', 100, 0.8);          // no change
purchase(5, '2025-11-10', 50, 'USD', 62.5, 1.25, { personAccount: '24451' }); // paid by a person: not a supplier debt
purchase(6, '2026-01-05', 80, 'USD', 100, 1.25);          // after the date
purchase(7, '2025-11-10', 160, 'USD', 200, 1.25);         // paid in full on 31.12
db.prepare("INSERT INTO ManualSettlement(companyId, purchaseId, amount, date, method, createdAt) VALUES (1, 7, 160, '2025-12-31', 'OTHER', datetime('now'))").run();
const fxEntries = () => db.prepare("SELECT date, debitAccount d, creditAccount c, amount, sourceId FROM GeneralEntry WHERE sourceType='FX_REVAL' ORDER BY id").all();
const refusal = async fn => { try { await fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };

test('preview: only unpaid supplier debts in a foreign currency on the date, the unpaid share converted at the ECB rate of the date', async () => {
  const p = await fx.revaluationPreview(db, 1, '2025-12-31', noFetch);
  assert.deepEqual(p.lines.map(l => [l.purchaseId, l.foreignOpen, l.eurOpen, l.eurRevalued, l.difference]), [
    [1, 1000, 800, 1000, 200], [2, 250, 200, 250, 50], [3, 100, 100, 125, 25], [4, 100, 125, 125, 0],
  ]);
  assert.equal(p.loss, 275); assert.equal(p.gain, 0); assert.equal(p.reversalDate, '2026-01-01');
  assert.deepEqual(p.missingRates, []); assert.equal(p.posted, false);
});

test('posting books the loss D 6803 / K 4430 per document and reverses it the next day; posting twice is refused', async () => {
  fx.applyRevaluation(db, 1, await fx.revaluationPreview(db, 1, '2025-12-31', noFetch));
  assert.deepEqual(fxEntries().map(e => [e.date, e.d, e.c, e.amount, e.sourceId]), [
    ['2025-12-31', '6803', '4430', 200, 1], ['2026-01-01', '4430', '6803', 200, 1],
    ['2025-12-31', '6803', '4430', 50, 2], ['2026-01-01', '4430', '6803', 50, 2],
    ['2025-12-31', '6803', '4430', 25, 3], ['2026-01-01', '4430', '6803', 25, 3],
  ]);
  const p = await fx.revaluationPreview(db, 1, '2025-12-31', noFetch);
  assert.equal(p.posted, true); assert.equal(p.postedEntries, 6);
  assert.equal((await refusal(() => fx.applyRevaluation(db, 1, p))).status, 409);
});

test('the loss is a financial expense of the year: the year-end closing sees it and the next year starts from the reversal', () => {
  const s = yc.yearCloseStatus(db, 1, 2025);
  assert.equal(s.lines.find(l => l.account === '6803').balance, 275);
  const y2026 = yc.yearCloseStatus(db, 1, 2026);
  assert.equal(y2026.lines.find(l => l.account === '6803').balance, -275);
});

test('a stronger euro gives a gain D 4430 / K 5803; deleting a purchase removes its revaluation; undo removes the rest', async () => {
  fx.cancelRevaluation(db, 1, '2025-12-31');
  assert.equal(fxEntries().length, 0);
  db.prepare("INSERT INTO ExchangeRate(date, currency, rate, source) VALUES ('2025-12-30', 'USD', 2.0, 'ECB')").run();
  const p = await fx.revaluationPreview(db, 1, '2025-12-30', noFetch);
  assert.deepEqual(p.lines.filter(l => l.currency === 'USD').map(l => [l.purchaseId, l.difference]), [[1, -300], [2, -75], [7, -60]], 'invoice 7 is paid only on 31.12');
  assert.deepEqual(p.missingRates, ['GBP'], 'no GBP rate on or before the date within the gap: the line stays without a difference');
  fx.applyRevaluation(db, 1, p);
  assert.deepEqual(fxEntries().filter(e => e.date === '2025-12-30').map(e => [e.d, e.c, e.amount]), [['4430', '5803', 300], ['4430', '5803', 75], ['4430', '5803', 60]]);
  db.prepare('DELETE FROM Purchase WHERE id=1').run();
  assert.deepEqual(fxEntries().map(e => e.sourceId), [2, 2, 7, 7]);
  assert.equal(fx.cancelRevaluation(db, 1, '2025-12-30'), 4);
  assert.equal((await refusal(() => fx.cancelRevaluation(db, 1, '2025-12-30'))).status, 404);
});

test('a locked period and a bad date are refused', async () => {
  db.prepare("INSERT INTO AccountingLock(companyId, lockedThrough, reason) VALUES (1, '2025-12-31', 'test')").run();
  const p = await fx.revaluationPreview(db, 1, '2025-12-31', noFetch);
  assert.equal(p.locked, true);
  assert.equal((await refusal(() => fx.applyRevaluation(db, 1, p))).status, 409);
  assert.equal((await refusal(() => fx.revaluationPreview(db, 1, '2025-13-01', noFetch))).status, 400);
});
