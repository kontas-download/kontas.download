import { NextResponse } from 'next/server';
import { checkOrigin, currentUser, requireAdminApi, requireApiAccess } from '@/lib/access';
import { approvalQueue, approvalRoute, saveApprovalRoute } from '@/lib/approvals';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';
import { withDocuments } from '@/lib/purchase-document-attach';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
async function overview() {
  const db = getDb(), companyId = await getActiveCompanyId(), user = (await currentUser())!;
  const admin = user.role === 'admin';
  // The list of colleagues is for the administrator, who sets the route.
  const users = admin ? db.prepare('SELECT id, name FROM User WHERE disabledAt IS NULL ORDER BY LOWER(name), id').all() : [];
  return NextResponse.json({ route: approvalRoute(db, companyId), queue: withDocuments(db, companyId, approvalQueue(db, companyId, user.id)), users, admin }, noStore);
}

export async function GET() {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    return await overview();
  } catch (err) { return apiError(err); }
}

// The approval route of the company. body: { companyId, steps: [{ userId, fromAmount }] }; an empty list switches approval off.
export async function PUT(request: Request) {
  try {
    const denied = await requireAdminApi();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json(), companyId = await getActiveCompanyId();
    if (!body?.companyId) throw new HttpError(400, 'Neteisingi duomenys');
    assertFormCompany(body.companyId, companyId);
    saveApprovalRoute(getDb(), companyId, (await currentUser())!.id, body.steps);
    return await overview();
  } catch (err) { return apiError(err); }
}
