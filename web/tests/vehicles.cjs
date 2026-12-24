const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-vehicles-'));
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
const v = require('../src/lib/vehicles.ts');
const { renderVehicleSheet } = require('../src/lib/vehicle-pdf.ts');
const { exportCompany, importCompanyPackage } = require('../src/lib/company-package.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id,name,code,isVatPayer,taxMode,currencyCode,isDefault,createdAt,updatedAt) VALUES (1,'UAB Vežėja','300000001',1,'STANDARD_VAT','EUR',0,datetime('now'),datetime('now')),(2,'UAB Kita','300000002',0,'NON_VAT','EUR',0,datetime('now'),datetime('now'))").run();
db.prepare("INSERT INTO Purchase(id,companyId,series,number,purchaseDate,clientName,sumWithoutVat,vat,sumWithVat,currencyCode,createdAt) VALUES(1,1,'DK','77','2026-12-05','Degalinė',150,31.5,181.5,'EUR',datetime('now'))").run();
const refuse = (fn, status) => assert.throws(fn, e => e.status === status);
const car = v.saveVehicle(db, 1, { plate: 'abc 123', name: 'VW Caddy', fuel: 'DIESEL', startDate: '2026-11-01', startOdometer: 1000, startTank: 10, norm: '6,0', orderNo: 'V-1' });
const trip = (date, from, to, extra = {}) => v.saveVehicleTrip(db, 1, { vehicleId: car, date, driver: 'Jonas', route: 'Vilnius – Kaunas', purpose: 'Klientas', odometerFrom: from, odometerTo: to, ...extra });

test('trips: the odometer may not overlap or go against the dates, and starts with the vehicle', () => {
  trip('2026-11-10', 1000, 1100); trip('2026-11-20', 1150, 1200);
  refuse(() => trip('2026-11-15', 1090, 1120), 409);
  refuse(() => trip('2026-11-25', 1110, 1120), 409);
  refuse(() => trip('2026-10-30', 1100, 1110), 400);
  refuse(() => trip('2026-11-12', 1120, 1120), 400);
  refuse(() => v.saveVehicleTrip(db, 2, { vehicleId: car, date: '2026-11-12', driver: 'A', route: 'B', odometerFrom: 1100, odometerTo: 1110 }), 404);
});

test('without a measured balance the consumption is the norm and the tank carries over to the next month', () => {
  const r = v.vehicleReport(db, 1, car, '2026-11');
  assert.deepEqual([r.km, r.gapKm, r.fuel.norm, r.fuel.actual, r.fuel.overNorm, r.tank.closing, r.odometer.to], [150, 50, 9, 9, 0, 1, 1200]);
  assert.deepEqual(r.warnings, ['gap']); assert.equal(r.fuel.amounts.work, null, 'no fill yet, so no price');
  assert.equal(v.vehicleReport(db, 1, car, '2026-12').tank.opening, 1);
});

test('one invoice is split between fills; the norm of the day applies; the excess over the norm and private use are separated', () => {
  assert.equal(v.fuelPurchases(db, 1, '2026-11')[0].cost, 150, 'net for a VAT payer; an invoice of the next month is offered too');
  v.saveNorm(db, 1, { vehicleId: car, validFrom: '2026-12-15', norm: 8, orderNo: 'V-2' });
  trip('2026-12-10', 1200, 1500); trip('2026-12-20', 1500, 1600, { private: true });
  v.saveFill(db, 1, { vehicleId: car, date: '2026-12-05', quantity: 40, amount: 60, purchaseId: 1 });
  assert.equal(v.fuelPurchases(db, 1, '2026-12')[0].cost, 90, 'the rest of the invoice');
  v.saveTank(db, 1, { vehicleId: car, month: '2026-12', tankEnd: 10 });
  const r = v.vehicleReport(db, 1, car, '2026-12');
  assert.deepEqual([r.fuel.norm, r.fuel.actual, r.fuel.overNorm, r.fuel.withinNorm, r.fuel.private, r.fuel.work], [26, 31, 5, 26, 6.5, 19.5]);
  assert.deepEqual([r.fuel.price, r.fuel.amounts], [1.5, { work: 29.25, private: 9.75, overNorm: 7.5 }]);
  assert.deepEqual([r.workKm, r.privateKm, r.gapKm, r.warnings], [300, 100, 0, ['overNorm']]);
  assert.equal(v.vehicleReport(db, 1, car, '2027-01').tank.opening, 10, 'the measured balance is the next opening');
  v.saveTank(db, 1, { vehicleId: car, month: '2026-12', tankEnd: '' });
  assert.equal(v.vehicleReport(db, 1, car, '2026-12').tank.closing, 15);
  v.saveTank(db, 1, { vehicleId: car, month: '2026-12', tankEnd: 10 });
});

test('a vehicle in use is not deleted, its last norm stays, a deleted purchase leaves the fill', () => {
  refuse(() => v.deleteVehicle(db, 1, car), 409);
  refuse(() => v.saveVehicle(db, 1, { id: car, plate: 'ABC123', name: 'X', fuel: 'DIESEL', startDate: '2026-12-01', startOdometer: 1000 }), 409);
  refuse(() => v.saveVehicle(db, 1, { plate: 'ABC123', name: 'X', fuel: 'DIESEL', startDate: '2026-12-01', startOdometer: 0, norm: 5 }), 409);
  const other = v.saveVehicle(db, 1, { plate: 'EV1', name: 'EV', fuel: 'ELECTRIC', startDate: '2026-12-01', startOdometer: 0, norm: 18 });
  refuse(() => v.deleteNorm(db, 1, { vehicleId: other, validFrom: '2026-12-01' }), 409);
  assert.equal(v.vehicleReport(db, 1, other, '2026-12').unit, 'kWh');
  v.deleteVehicle(db, 1, other); assert.equal(v.listVehicles(db, 1).length, 1);
});

test('the PDF is made, and the records travel in the company package', async () => {
  const pdf = await renderVehicleSheet({ name: 'UAB Vežėja', code: '300000001' }, v.vehicleReport(db, 1, car, '2026-12'));
  assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), '%PDF-');
  if (process.env.PDF_OUT) fs.writeFileSync(process.env.PDF_OUT, pdf);
  const r = importCompanyPackage(db, JSON.parse(JSON.stringify(exportCompany(db, 1))), { commit: true, name: 'Kopija', allowDuplicateCode: true });
  assert.deepEqual(r.problems, []);
  const copy = v.listVehicles(db, r.companyId)[0], a = v.vehicleReport(db, 1, car, '2026-12'), b = v.vehicleReport(db, r.companyId, copy.id, '2026-12');
  assert.deepEqual([b.fuel, b.tank, b.km, b.fills[0].purchase], [a.fuel, a.tank, a.km, 'DK 77']);
  assert.notEqual(b.fills[0].purchaseId, 1);
  db.prepare('DELETE FROM Purchase WHERE id=1').run();
  assert.deepEqual(v.vehicleReport(db, 1, car, '2026-12').fills.map(f => [f.quantity, f.purchaseId]), [[40, null]]);
});
