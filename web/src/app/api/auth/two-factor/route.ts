import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { checkOrigin, currentUser } from '@/lib/access';
import { countAttempt, verifyPassword } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { apiError, HttpError } from '@/lib/errors';
import { confirmTwoFactor, removeTwoFactor, replaceRecoveryCodes, requireSecondStep, startTwoFactor, twoFactorStatus } from '@/lib/two-factor';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    const user = await currentUser();
    if (!user) throw new HttpError(401, 'Reikia prisijungti');
    return NextResponse.json(twoFactorStatus(getDb(), user.id), noStore);
  } catch (error) { return apiError(error); }
}

// The signed-in user's own second step. body: { action: 'start', password } | { action: 'confirm', code } | { action: 'codes' | 'disable', password, code }.
// An open session alone is not enough to change it: the password is asked too, and wrong ones count towards the sign-in limit.
export async function POST(request: Request) {
  try {
    const user = await currentUser();
    if (!user) throw new HttpError(401, 'Reikia prisijungti');
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const body = await request.json();
    const db = getDb(), action = body?.action;
    if (action === 'confirm') {
      const token = (await cookies()).get('auth_session')?.value || '';
      return NextResponse.json({ recoveryCodes: confirmTwoFactor(db, user, typeof body.code === 'string' ? body.code : '', token) }, noStore);
    }
    if (!['start', 'codes', 'disable'].includes(action)) throw new HttpError(400, 'Nežinomas veiksmas');
    if (typeof body.password !== 'string' || !body.password || body.password.length > 1024) throw new HttpError(400, 'Nurodykite dabartinį slaptažodį');
    const key = user.email.trim().toLowerCase();
    if (!countAttempt(db, key)) throw new HttpError(429, 'Per daug bandymų. Pabandykite vėliau.');
    const { passwordHash } = db.prepare('SELECT passwordHash FROM User WHERE id=?').get(user.id) as { passwordHash: string };
    if (!(await verifyPassword(body.password, passwordHash))) throw new HttpError(400, 'Dabartinis slaptažodis nurodytas neteisingai');
    db.prepare('DELETE FROM LoginAttempt WHERE email=?').run(key);
    if (action === 'start') return NextResponse.json(startTwoFactor(db, user), noStore);
    requireSecondStep(db, user, body.code);
    if (action === 'codes') return NextResponse.json({ recoveryCodes: replaceRecoveryCodes(db, user) }, noStore);
    removeTwoFactor(db, user.id, user);
    return NextResponse.json(twoFactorStatus(db, user.id), noStore);
  } catch (error) { return apiError(error); }
}
