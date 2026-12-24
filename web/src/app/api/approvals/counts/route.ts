import { NextResponse } from 'next/server';
import { currentUser, requireApiAccess } from '@/lib/access';
import { approvalQueue } from '@/lib/approvals';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError } from '@/lib/errors';

// How many purchases wait for the signed-in user, for the menu.
export async function GET() {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const mine = approvalQueue(getDb(), await getActiveCompanyId(), (await currentUser())!.id).filter(r => r.mine).length;
    return NextResponse.json({ mine }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) { return apiError(err); }
}
