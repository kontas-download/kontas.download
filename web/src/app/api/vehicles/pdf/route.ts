import { requireApiAccess } from '@/lib/access';
import { apiError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompany } from '@/lib/company';
import { vehicleReport } from '@/lib/vehicles';
import { renderVehicleSheet } from '@/lib/vehicle-pdf';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const company = await getActiveCompany();
    const q = new URL(request.url).searchParams, report = vehicleReport(getDb(), company.id, q.get('id'), q.get('month'));
    const pdf = await renderVehicleSheet(company, report);
    return new Response(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="keliones-lapas-${report.vehicle.plate.replace(/[^A-Z0-9]/g, "")}-${report.month}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (err) {
    return apiError(err);
  }
}
