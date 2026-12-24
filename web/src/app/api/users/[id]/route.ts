import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { requireAdminApi, checkOrigin, currentUser } from '@/lib/access';
import { getDb } from '@/lib/db';
import { apiError, HttpError } from '@/lib/errors';
import { updateUser, deleteUser, getUser } from '@/lib/users';
import { removeTwoFactor } from '@/lib/two-factor';
import { revokeUserSessions } from '@/lib/auth';
type Context = { params: Promise<{ id: string }> };

async function userId(context: Context) {
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Neteisingas ID');
  return id;
}

// Name, role, disable/enable, password reset (a generated password is returned once), or { resetTwoFactor: true } alone.
export async function PATCH(request: Request, context: Context) {
  try {
    const denied = await requireAdminApi();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const id = await userId(context);
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Neteisingi duomenys');
    const actor = await currentUser();
    if (body.resetTwoFactor === true) {
      const db = getDb(), user = getUser(db, id);
      // Your own second step is turned off in the settings, where the password and a code are asked.
      if (id === actor!.id) throw new HttpError(409, 'Savo dviejų veiksnių prisijungimą išjunkite nustatymuose');
      removeTwoFactor(db, actor!.id, user);
      revokeUserSessions(id);
      return NextResponse.json({ user: getUser(db, id) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const token = (await cookies()).get('auth_session')?.value || '';
    return NextResponse.json(await updateUser(getDb(), actor!.id, id, body, token), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}

// Deletes a user who never acted in the books; otherwise the user is disabled (deleted: false).
export async function DELETE(request: Request, context: Context) {
  try {
    const denied = await requireAdminApi();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const id = await userId(context);
    const actor = await currentUser();
    return NextResponse.json(deleteUser(getDb(), actor!.id, id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
