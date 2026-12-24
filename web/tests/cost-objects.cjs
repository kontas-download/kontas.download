const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

// Temporary database only; the working database is never opened.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-costobj-'));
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
const co = require('../src/lib/cost-objects.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (1, 'MB Testas', '1', 'EUR', 0, datetime('now'), datetime('now')), (2, 'Kita', '2', 'EUR', 0, datetime('now'), datetime('now'))").run();
// Documents post their entries through triggers.
db.prepare("INSERT INTO Sale (id, companyId, series, number, saleDate, clientName, sumWithoutVat, vat, sumWithVat, currencyCode, createdAt) VALUES (1, 1, 'S', '1', '2026-03-01', 'Pirkėjas', 1000, 0, 1000, 'EUR', datetime('now'))").run();
db.prepare("INSERT INTO Purchase (id, companyId, series, number, purchaseDate, clientName, sumWithoutVat, vat, sumWithVat, currencyCode, debitAccount, createdAt) VALUES (1, 1, 'P', '1', '2026-03-02', 'Degalinė', 300, 0, 300, 'EUR', '6118', datetime('now')), (2, 1, 'P', '2', '2026-03-03', 'Biuras', 100, 0, 100, 'EUR', '6118', datetime('now'))").run();
const manual = Number(db.prepare("INSERT INTO GeneralEntry (companyId, date, docNumber, debitAccount, creditAccount, amount, description, sourceType, createdAt) VALUES (1, '2026-03-04', 'PAZ-1', '6312', '4480', 50, 'Komandiruotė', 'MANUAL', datetime('now'))").run().lastInsertRowid);
db.prepare("INSERT INTO GeneralEntry (companyId, date, docNumber, debitAccount, creditAccount, amount, sourceType, createdAt) VALUES (1, '2026-12-31', 'U', '5001', '3411', 1000, 'YEAR_CLOSE', datetime('now'))").run();
const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
let car, proj;

test('objects: create, unique code per company, edit, refuse empty', () => {
  car = co.saveCostObject(db, 1, { code: 'AUTO1', name: 'Toyota', kind: 'VEHICLE' });
  proj = co.saveCostObject(db, 1, { code: 'P1', name: 'Projektas', kind: 'PROJECT' });
  assert.equal(refusal(() => co.saveCostObject(db, 1, { code: 'AUTO1', name: 'x' })).status, 409);
  assert.ok(co.saveCostObject(db, 2, { code: 'AUTO1', name: 'kitos įmonės' }));
  assert.equal(refusal(() => co.saveCostObject(db, 1, { code: '', name: 'x' })).status, 400);
  co.saveCostObject(db, 1, { id: car, code: 'AUTO1', name: 'Toyota Corolla', kind: 'VEHICLE' });
  assert.deepEqual(co.listCostObjects(db, 1).map(o => [o.code, o.name, o.kind]), [['AUTO1', 'Toyota Corolla', 'VEHICLE'], ['P1', 'Projektas', 'PROJECT']]);
});

test('assigning sources and the report per object (closing entries left out)', () => {
  const sources = co.assignableSources(db, 1, '2026-01-01', '2026-12-31');
  assert.deepEqual(sources.map(s => [s.sourceType, s.label, s.amount]).sort(), [['ENTRY', 'PAZ-1', 50], ['PURCHASE', 'P 1', 300], ['PURCHASE', 'P 2', 100], ['SALE', 'S 1', 1000]]);
  co.assignCostObject(db, 1, { costObjectId: car, items: [{ sourceType: 'PURCHASE', sourceId: 1 }, { sourceType: 'ENTRY', sourceId: manual }] });
  co.assignCostObject(db, 1, { costObjectId: proj, items: [{ sourceType: 'SALE', sourceId: 1 }] });
  assert.deepEqual(co.assignableSources(db, 1, '2026-01-01', '2026-12-31', true).map(s => s.label), ['P 2']);
  const r = co.costReport(db, 1, '2026-01-01', '2026-12-31').objects.map(o => [o.costObject?.code ?? null, o.income, o.expense, o.result]);
  assert.deepEqual(r, [['AUTO1', 0, 350, -350], ['P1', 1000, 0, 1000], [null, 0, 100, -100]]);
  const auto = co.costReport(db, 1, '2026-01-01', '2026-12-31').objects[0];
  assert.deepEqual(auto.accounts.map(a => [a.code, a.amount]), [['6118', 300], ['6312', 50]]);
});

test('editing a purchase keeps its object; deleting it removes the assignment; clearing and refusals', () => {
  db.prepare('UPDATE Purchase SET sumWithoutVat=320, sumWithVat=320 WHERE id=1').run();
  assert.equal(co.costReport(db, 1, '2026-01-01', '2026-12-31').objects[0].expense, 370, 'the regenerated entries still belong to the object');
  assert.equal(refusal(() => co.deleteCostObject(db, 1, car)).status, 409);
  db.prepare('DELETE FROM Purchase WHERE id=1').run();
  co.assignCostObject(db, 1, { costObjectId: null, items: [{ sourceType: 'ENTRY', sourceId: manual }] });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM CostAssignment WHERE costObjectId=?').get(car).n, 0);
  co.deleteCostObject(db, 1, car);
  assert.equal(refusal(() => co.assignCostObject(db, 1, { costObjectId: proj, items: [{ sourceType: 'PURCHASE', sourceId: 999 }] })).status, 404);
  assert.equal(refusal(() => co.assignCostObject(db, 2, { costObjectId: proj, items: [{ sourceType: 'SALE', sourceId: 1 }] })).status, 404, 'other company object');
  assert.equal(refusal(() => co.assignCostObject(db, 1, { costObjectId: proj, items: [{ sourceType: 'ENTRY', sourceId: 1 }] })).status, 404, 'only manual entries are assigned directly');
  assert.equal(refusal(() => co.costReport(db, 1, '2026-12-31', '2026-01-01')).status, 400);
});
