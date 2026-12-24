import { NextResponse } from 'next/server';
import { checkOrigin, currentUser, requireApiAccess } from '@/lib/access';
import { addComment, decide, deleteComment, documentTalk, restartApproval } from '@/lib/approvals';
import { getActiveCompanyId } from '@/lib/company';
import { getDb } from '@/lib/db';
import { apiError, assertFormCompany, HttpError } from '@/lib/errors';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// ?type=SALE|PURCHASE&id=: comments and approval steps of one document. They are internal: no PDF or letter includes them.
export async function GET(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    return NextResponse.json(documentTalk(getDb(), await getActiveCompanyId(), (await currentUser())!.id, params.get('type'), params.get('id')), noStore);
  } catch (err) { return apiError(err); }
}

// body: { companyId, type, id, action: 'comment' | 'approve' | 'reject' | 'restart' | 'delete', text?, sum? (approve, reject), commentId? (delete) }
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json(), companyId = await getActiveCompanyId();
    if (!body?.companyId) throw new HttpError(400, 'Neteisingi duomenys');
    assertFormCompany(body.companyId, companyId);
    const db = getDb(), user = (await currentUser())!;
    if (body.action === 'comment') addComment(db, companyId, user, body.type, body.id, body.text);
    else if (body.action === 'delete') deleteComment(db, companyId, user.id, body.commentId);
    else if (body.type !== 'PURCHASE') throw new HttpError(400, 'Nežinomas veiksmas');
    else if (body.action === 'approve' || body.action === 'reject') decide(db, companyId, user, body.id, body.action === 'approve', body.text, body.sum);
    else if (body.action === 'restart') restartApproval(db, companyId, user, body.id, body.text);
    else throw new HttpError(400, 'Nežinomas veiksmas');
    return NextResponse.json(documentTalk(db, companyId, user.id, body.type, body.id), noStore);
  } catch (err) { return apiError(err); }
}
