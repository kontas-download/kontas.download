import { NextResponse } from 'next/server';
import { requireApiAccess, checkOrigin, withCurrentActor } from '@/lib/access';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import * as v from '@/lib/vehicles';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// GET: vehicles and drivers; ?id&month=YYYY-MM: the trips and the fuel report of the month with the purchases to choose from.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const params = new URL(request.url).searchParams, db = getDb(), companyId = await getActiveCompanyId();
    if (!params.get('id')) return NextResponse.json({ vehicles: v.listVehicles(db, companyId), drivers: v.vehicleDrivers(db, companyId) }, noStore);
    return NextResponse.json({ report: v.vehicleReport(db, companyId, params.get('id'), params.get('month')), purchases: v.fuelPurchases(db, companyId, params.get('month')) }, noStore);
  } catch (err) {
    return apiError(err);
  }
}

// POST { action, companyId, ... }
const ACTIONS: Record<string, (db: ReturnType<typeof getDb>, companyId: number, body: Record<string, unknown>) => unknown> = {
  saveVehicle: v.saveVehicle, saveNorm: v.saveNorm, deleteNorm: v.deleteNorm, saveTrip: v.saveVehicleTrip, saveFill: v.saveFill, saveTank: v.saveTank,
  deleteVehicle: (db, c, b) => v.deleteVehicle(db, c, b.id), deleteTrip: (db, c, b) => v.deleteVehicleTrip(db, c, b.id), deleteFill: (db, c, b) => v.deleteFill(db, c, b.id),
};
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    assertFormCompany(body.companyId, companyId);
    if (typeof body.action !== 'string' || !Object.hasOwn(ACTIONS, body.action)) throw new HttpError(400, 'Neteisingi duomenys');
    const id = await withCurrentActor(() => ACTIONS[body.action](getDb(), companyId, body));
    return NextResponse.json({ ok: true, id: typeof id === 'number' ? id : null });
  } catch (err) {
    return apiError(err);
  }
}
