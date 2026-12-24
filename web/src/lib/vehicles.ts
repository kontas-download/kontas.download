import type Database from 'better-sqlite3';
import { HttpError } from './errors';

// Trip log and monthly fuel report of company vehicles.
// VMI on corporate income tax law art. 17 (deductions): only fuel actually used for the business is deductible, not above the
// approved norm; the company itself chooses the supporting document (a consumption report, a write-off act; trip sheets are not
// the only way) and it is signed by the responsible persons. The norm is approved by the company and entered by the user.
//   norm    = sum of (km of a trip x norm valid on its date / 100)
//   actual  = tank at the start + filled - measured tank at the end; without a measurement the consumption is taken at the norm
//             and the tank at the end is calculated
// The report posts nothing: fuel is booked by its purchase, the accountant decides about the part above the norm and private use.
export const FUELS = ['PETROL', 'DIESEL', 'LPG', 'ELECTRIC'] as const;
export type Fuel = (typeof FUELS)[number];
export interface Vehicle { id: number; plate: string; name: string; fuel: Fuel; startDate: string; startOdometer: number; startTank: number; active: number }
export interface Norm { validFrom: string; norm: number; orderNo: string | null }
export interface VehicleTrip { id: number; date: string; driver: string; route: string; purpose: string | null; odometerFrom: number; odometerTo: number; private: number }
export interface Fill { id: number; date: string; quantity: number; amount: number; purchaseId: number | null; purchase: string | null; note: string | null }

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const validDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const nextMonth = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`; };
function num(v: unknown, message: string, { min = 0, max = 10_000_000, integer = false } = {}): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/\s/g, '').replace(',', '.')) : NaN;
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new HttpError(400, message);
  return integer ? n : r2(n);
}
const date = (v: unknown) => { if (!validDate(v)) throw new HttpError(400, 'Neteisinga data'); return v; };
export function checkedMonth(v: unknown): string {
  if (typeof v !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(v)) throw new HttpError(400, 'Neteisingas mėnuo');
  return v;
}

function vehicle(db: Database.Database, companyId: number, id: unknown): Vehicle {
  const v = Number.isSafeInteger(Number(id)) ? db.prepare('SELECT id,plate,name,fuel,startDate,startOdometer,startTank,active FROM Vehicle WHERE id=? AND companyId=?').get(Number(id), companyId) as Vehicle | undefined : undefined;
  if (!v) throw new HttpError(404, 'Automobilis nerastas');
  return v;
}
const norms = (db: Database.Database, id: number) => db.prepare('SELECT validFrom,norm,orderNo FROM VehicleNorm WHERE vehicleId=? ORDER BY validFrom').all(id) as Norm[];
/** The norm of a date; the first one also covers the days before it. */
export const normOn = (list: Norm[], day: string) => (list.filter(n => n.validFrom <= day).at(-1) ?? list[0]).norm;

export function listVehicles(db: Database.Database, companyId: number) {
  return (db.prepare('SELECT id,plate,name,fuel,startDate,startOdometer,startTank,active FROM Vehicle WHERE companyId=? ORDER BY active DESC, plate').all(companyId) as Vehicle[]).map(v => ({ ...v, norms: norms(db, v.id) }));
}
export const vehicleDrivers = (db: Database.Database, companyId: number) => (db.prepare(`SELECT name FROM Employee WHERE companyId=@c AND active=1 UNION SELECT driver FROM VehicleTrip WHERE companyId=@c ORDER BY 1`).all({ c: companyId }) as { name: string }[]).map(r => r.name);

/** Creates a vehicle (with its first norm) or changes it. */
export function saveVehicle(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const existing = input.id ? vehicle(db, companyId, input.id) : null;
  const plate = text(input.plate, 15).toUpperCase().replace(/\s+/g, ''), name = text(input.name, 100);
  if (!plate || !name) throw new HttpError(400, 'Nurodykite valstybinį numerį ir modelį');
  if (!(FUELS as readonly unknown[]).includes(input.fuel)) throw new HttpError(400, 'Pasirinkite degalų rūšį');
  const row = { companyId, plate, name, fuel: input.fuel, startDate: date(input.startDate), startOdometer: num(input.startOdometer, 'Neteisinga odometro reikšmė', { integer: true }),
    startTank: num(input.startTank || 0, 'Neteisingas degalų kiekis', { max: 5000 }), active: input.active === false || input.active === 0 ? 0 : 1 };
  try {
    return db.transaction(() => {
      if (existing) {
        const early = db.prepare('SELECT 1 FROM VehicleTrip WHERE vehicleId=@id AND (date<@d OR odometerFrom<@o) UNION SELECT 1 FROM VehicleFuel WHERE vehicleId=@id AND date<@d').get({ id: existing.id, d: row.startDate, o: row.startOdometer });
        if (early) throw new HttpError(409, 'Yra kelionių ar degalų įrašų, ankstesnių už apskaitos pradžią');
        db.prepare('UPDATE Vehicle SET plate=@plate,name=@name,fuel=@fuel,startDate=@startDate,startOdometer=@startOdometer,startTank=@startTank,active=@active WHERE id=@id AND companyId=@companyId').run({ ...row, id: existing.id });
        return existing.id;
      }
      const norm = num(input.norm, 'Neteisinga degalų norma', { min: 0.1, max: 200 });
      const id = Number(db.prepare('INSERT INTO Vehicle(companyId,plate,name,fuel,startDate,startOdometer,startTank,active) VALUES(@companyId,@plate,@name,@fuel,@startDate,@startOdometer,@startTank,@active)').run(row).lastInsertRowid);
      db.prepare('INSERT INTO VehicleNorm(companyId,vehicleId,validFrom,norm,orderNo) VALUES(?,?,?,?,?)').run(companyId, id, row.startDate, norm, text(input.orderNo, 60) || null);
      return id;
    }).immediate();
  } catch (e) {
    if (e instanceof Error && /UNIQUE/.test(e.message)) throw new HttpError(409, 'Automobilis tokiu numeriu jau yra');
    throw e;
  }
}
export function deleteVehicle(db: Database.Database, companyId: number, id: unknown) {
  const v = vehicle(db, companyId, id);
  if (db.prepare('SELECT 1 FROM VehicleTrip WHERE vehicleId=@id UNION SELECT 1 FROM VehicleFuel WHERE vehicleId=@id').get({ id: v.id })) throw new HttpError(409, 'Automobilis turi kelionių ar degalų įrašų: pažymėkite jį nenaudojamu');
  db.prepare('DELETE FROM Vehicle WHERE id=? AND companyId=?').run(v.id, companyId);
}

export function saveNorm(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const v = vehicle(db, companyId, input.vehicleId);
  db.prepare('INSERT INTO VehicleNorm(companyId,vehicleId,validFrom,norm,orderNo) VALUES(?,?,?,?,?) ON CONFLICT(vehicleId,validFrom) DO UPDATE SET norm=excluded.norm, orderNo=excluded.orderNo')
    .run(companyId, v.id, date(input.validFrom), num(input.norm, 'Neteisinga degalų norma', { min: 0.1, max: 200 }), text(input.orderNo, 60) || null);
}
export function deleteNorm(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const v = vehicle(db, companyId, input.vehicleId);
  if (norms(db, v.id).length < 2) throw new HttpError(409, 'Automobiliui turi likti bent viena norma');
  db.prepare('DELETE FROM VehicleNorm WHERE vehicleId=? AND validFrom=?').run(v.id, date(input.validFrom));
}

/** A trip may not overlap another one on the odometer, and the odometer must grow with the date. */
export function saveVehicleTrip(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const v = vehicle(db, companyId, input.vehicleId), id = input.id ? Number(input.id) : 0;
  if (id && !db.prepare('SELECT 1 FROM VehicleTrip WHERE id=? AND vehicleId=?').get(id, v.id)) throw new HttpError(404, 'Kelionė nerasta');
  const row = { companyId, vehicleId: v.id, id, date: date(input.date), driver: text(input.driver, 120), route: text(input.route, 300), purpose: text(input.purpose, 300) || null,
    odometerFrom: num(input.odometerFrom, 'Neteisinga odometro reikšmė', { integer: true }), odometerTo: num(input.odometerTo, 'Neteisinga odometro reikšmė', { integer: true }), private: input.private === true || input.private === 1 ? 1 : 0 };
  if (!row.driver || !row.route) throw new HttpError(400, 'Nurodykite vairuotoją ir maršrutą');
  if (row.odometerTo <= row.odometerFrom) throw new HttpError(400, 'Odometro pabaigos reikšmė turi būti didesnė už pradžios');
  if (row.date < v.startDate || row.odometerFrom < v.startOdometer) throw new HttpError(400, 'Kelionė ankstesnė už automobilio apskaitos pradžią');
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM VehicleTrip WHERE vehicleId=@vehicleId AND id<>@id AND odometerFrom<@odometerTo AND odometerTo>@odometerFrom').get(row)) throw new HttpError(409, 'Odometro reikšmės persidengia su kita kelione');
    if (db.prepare('SELECT 1 FROM VehicleTrip WHERE vehicleId=@vehicleId AND id<>@id AND ((date<@date AND odometerFrom>=@odometerTo) OR (date>@date AND odometerTo<=@odometerFrom))').get(row)) throw new HttpError(409, 'Odometro reikšmės nesutampa su kelionių datų eile');
    if (id) { db.prepare('UPDATE VehicleTrip SET date=@date,driver=@driver,route=@route,purpose=@purpose,odometerFrom=@odometerFrom,odometerTo=@odometerTo,private=@private WHERE id=@id AND vehicleId=@vehicleId').run(row); return id; }
    return Number(db.prepare('INSERT INTO VehicleTrip(companyId,vehicleId,date,driver,route,purpose,odometerFrom,odometerTo,private) VALUES(@companyId,@vehicleId,@date,@driver,@route,@purpose,@odometerFrom,@odometerTo,@private)').run(row).lastInsertRowid);
  }).immediate();
}
export function deleteVehicleTrip(db: Database.Database, companyId: number, id: unknown) {
  if (!db.prepare('DELETE FROM VehicleTrip WHERE id=? AND companyId=?').run(Number(id), companyId).changes) throw new HttpError(404, 'Kelionė nerasta');
}

export function saveFill(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const v = vehicle(db, companyId, input.vehicleId), day = date(input.date);
  if (day < v.startDate) throw new HttpError(400, 'Data ankstesnė už automobilio apskaitos pradžią');
  const purchaseId = input.purchaseId ? Number(input.purchaseId) : null;
  if (purchaseId !== null) {
    if (!db.prepare('SELECT 1 FROM Purchase WHERE id=? AND companyId=?').get(purchaseId, companyId)) throw new HttpError(404, 'Pirkimas nerastas');
  }
  return Number(db.prepare('INSERT INTO VehicleFuel(companyId,vehicleId,date,quantity,amount,purchaseId,note) VALUES(?,?,?,?,?,?,?)')
    .run(companyId, v.id, day, num(input.quantity, 'Neteisingas degalų kiekis', { min: 0.01, max: 5000 }), num(input.amount, 'Neteisinga suma'), purchaseId, text(input.note, 200) || null).lastInsertRowid);
}
export function deleteFill(db: Database.Database, companyId: number, id: unknown) {
  if (!db.prepare('DELETE FROM VehicleFuel WHERE id=? AND companyId=?').run(Number(id), companyId).changes) throw new HttpError(404, 'Įrašas nerastas');
}

/** The measured tank balance at the end of the month; empty = not measured. */
export function saveTank(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const v = vehicle(db, companyId, input.vehicleId), month = checkedMonth(input.month);
  if (month < v.startDate.slice(0, 7)) throw new HttpError(400, 'Data ankstesnė už automobilio apskaitos pradžią');
  if (input.tankEnd === '' || input.tankEnd === null || input.tankEnd === undefined) db.prepare('DELETE FROM VehicleTank WHERE vehicleId=? AND month=?').run(v.id, month);
  else db.prepare('INSERT INTO VehicleTank(companyId,vehicleId,month,tankEnd) VALUES(?,?,?,?) ON CONFLICT(vehicleId,month) DO UPDATE SET tankEnd=excluded.tankEnd').run(companyId, v.id, month, num(input.tankEnd, 'Neteisingas degalų kiekis', { max: 5000 }));
}

export function vehicleReport(db: Database.Database, companyId: number, id: unknown, monthInput: unknown) {
  const v = vehicle(db, companyId, id), month = checkedMonth(monthInput), list = norms(db, v.id);
  const allTrips = db.prepare('SELECT id,date,driver,route,purpose,odometerFrom,odometerTo,private FROM VehicleTrip WHERE vehicleId=? AND substr(date,1,7)<=? ORDER BY odometerFrom').all(v.id, month) as VehicleTrip[];
  const allFills = db.prepare(`SELECT f.id,f.date,f.quantity,f.amount,f.purchaseId,TRIM(COALESCE(p.series,'')||' '||COALESCE(p.number,'')) purchase,f.note FROM VehicleFuel f LEFT JOIN Purchase p ON p.id=f.purchaseId WHERE f.vehicleId=? AND substr(f.date,1,7)<=? ORDER BY f.date,f.id`).all(v.id, month) as Fill[];
  const measured = new Map((db.prepare('SELECT month,tankEnd FROM VehicleTank WHERE vehicleId=?').all(v.id) as { month: string; tankEnd: number }[]).map(t => [t.month, t.tankEnd]));
  const usage = (m: string, opening: number) => {
    const trips = allTrips.filter(t => t.date.startsWith(m)), fills = allFills.filter(f => f.date.startsWith(m));
    const norm = r2(trips.reduce((a, t) => a + (t.odometerTo - t.odometerFrom) * normOn(list, t.date) / 100, 0));
    const filled = r2(fills.reduce((a, f) => a + f.quantity, 0));
    const tankEnd = measured.get(m);
    const actual = tankEnd === undefined ? norm : r2(opening + filled - tankEnd);
    return { trips, fills, norm, filled, actual, measured: tankEnd !== undefined, closing: tankEnd ?? r2(opening + filled - norm) };
  };
  let opening = v.startTank;
  for (let m = v.startDate.slice(0, 7); m < month; m = nextMonth(m)) opening = usage(m, opening).closing;
  const u = usage(month, opening);
  const before = allTrips.filter(t => t.date.slice(0, 7) < month).at(-1)?.odometerTo ?? v.startOdometer;
  let last = before;
  const trips = u.trips.map(t => { const gap = t.odometerFrom - last; last = t.odometerTo; return { ...t, km: t.odometerTo - t.odometerFrom, gap }; });
  const sum = (f: (t: (typeof trips)[number]) => number) => trips.reduce((a, t) => a + f(t), 0);
  const km = sum(t => t.km), privateKm = sum(t => (t.private ? t.km : 0)), gapKm = sum(t => t.gap);
  const overNorm = Math.max(0, r2(u.actual - u.norm)), withinNorm = Math.max(0, r2(u.actual - overNorm));
  const privateFuel = km ? r2(withinNorm * privateKm / km) : 0;
  // Average price of the month's fills, or of the last earlier month with fills.
  const priced = u.fills.length ? u.fills : allFills.filter(f => f.date.slice(0, 7) === allFills.at(-1)?.date.slice(0, 7));
  const litres = priced.reduce((a, f) => a + f.quantity, 0), price = litres ? priced.reduce((a, f) => a + f.amount, 0) / litres : null;
  const value = (q: number) => (price === null ? null : r2(q * price));
  const warnings: string[] = [];
  if (month < v.startDate.slice(0, 7)) warnings.push('beforeStart');
  if (gapKm > 0) warnings.push('gap');
  if (!u.measured && u.closing < 0) warnings.push('negativeTank');
  if (u.measured && u.actual < 0) warnings.push('negativeUse');
  if (overNorm > 0) warnings.push('overNorm');
  return {
    vehicle: v, norms: list, month, unit: v.fuel === 'ELECTRIC' ? 'kWh' : 'l', trips, fills: u.fills,
    odometer: { from: before, to: last }, km, workKm: km - privateKm, privateKm, gapKm,
    tank: { opening, filled: u.filled, closing: u.closing, measured: u.measured },
    fuel: { norm: u.norm, actual: u.actual, withinNorm, overNorm, private: privateFuel, work: r2(withinNorm - privateFuel), price: price === null ? null : Math.round(price * 1000) / 1000,
      amounts: { work: value(r2(withinNorm - privateFuel)), private: value(privateFuel), overNorm: value(overNorm) } },
    warnings,
  };
}
export type VehicleReport = ReturnType<typeof vehicleReport>;

/** Purchases of the month and the next one (a fuel card invoice comes later) with the part of their cost not yet given to fills.
 *  The cost is what went to expenses: net for a VAT payer, gross otherwise. One invoice may cover several fills and vehicles. */
export function fuelPurchases(db: Database.Database, companyId: number, monthInput: unknown) {
  const month = checkedMonth(monthInput);
  return db.prepare(`SELECT * FROM (SELECT p.id, substr(p.purchaseDate,1,10) date, TRIM(COALESCE(p.series,'')||' '||COALESCE(p.number,'')) label, p.clientName,
      ROUND(CASE WHEN COALESCE(c.taxMode, CASE WHEN c.isVatPayer=1 THEN 'STANDARD_VAT' ELSE 'NON_VAT' END)='NON_VAT' THEN p.sumWithVat ELSE p.sumWithoutVat END
        - COALESCE((SELECT SUM(f.amount) FROM VehicleFuel f WHERE f.purchaseId=p.id),0),2) cost
    FROM Purchase p JOIN Company c ON c.id=p.companyId WHERE p.companyId=? AND COALESCE(p.docType,'SF')<>'KS' AND substr(p.purchaseDate,1,7) IN (?,?)) WHERE cost>0 ORDER BY date, id`)
    .all(companyId, month, nextMonth(month)) as { id: number; date: string; label: string; clientName: string | null; cost: number }[];
}
