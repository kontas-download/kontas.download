import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { hashPassword, verifyPasswordDetail, createSessionToken, SESSION_SECONDS, countAttempt } from '@/lib/auth';
import { checkOrigin, isRole } from '@/lib/access';
import { logUser } from '@/lib/users';
import { checkSecondStep, twoFactorEnabled } from '@/lib/two-factor';
import { apiError, HttpError } from '@/lib/errors';
export async function POST(request: Request) {
  try {
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const { email, password, code } = await request.json();
    if (typeof email !== 'string' || email.length > 254 || !email.trim() || typeof password !== 'string' || !password || password.length > 1024) {
      return NextResponse.json({ error: 'Nurodykite teisingą el. paštą ir slaptažodį' }, { status: 400 });
    }
    const db = getDb();
    const normalized = email.trim().toLowerCase();
    if (!countAttempt(db, normalized)) return NextResponse.json({ error: 'Per daug bandymų. Pabandykite vėliau.' }, { status: 429, headers: { 'Retry-After': '900' } });
    const user = db.prepare('SELECT id, email, name, passwordHash, role, disabledAt FROM User WHERE LOWER(email) = ?').get(normalized) as { id: number; email: string; name: string; passwordHash: string; role: string; disabledAt: number | null } | undefined;
    const { valid, needsRehash } = user ? await verifyPasswordDetail(password, user.passwordHash) : { valid: (await hashPassword(password), false), needsRehash: false };
    // Disabled users and unknown roles get the same answer as a wrong password.
    if (!user || !valid || user.disabledAt != null || !isRole(user.role)) throw new HttpError(401, 'Neteisingas el. paštas arba slaptažodis');
    if (twoFactorEnabled(db, user.id)) {
      // The password is right; the page asks for the second step and sends everything again with the code.
      if (code === undefined) return NextResponse.json({ twoFactorRequired: true }, { headers: { 'Cache-Control': 'no-store' } });
      const second = checkSecondStep(db, user, code);
      if (second === 'LIMIT') throw new HttpError(429, 'Per daug neteisingų kodų. Naudokite atkūrimo kodą arba bandykite po paros.');
      if (second === 'WRONG') throw new HttpError(401, 'Kodas neteisingas. Patikrinkite, ar telefono laikas tikslus.');
    }
    if (needsRehash || !user.passwordHash.startsWith('scrypt:')) db.prepare('UPDATE User SET passwordHash = ? WHERE id = ?').run(await hashPassword(password), user.id);
    db.prepare('DELETE FROM LoginAttempt WHERE email = ?').run(normalized);
    logUser(db, user.id, user, 'LOGIN');
    const token = createSessionToken(user);
    const response = NextResponse.json({ success: true, user: { id: user.id, email: user.email, name: user.name } });
    response.cookies.set({ name: 'auth_session', value: token, httpOnly: true, secure: process.env.COOKIE_SECURE !== 'false' && (process.env.NODE_ENV === 'production' || new URL(request.url).protocol === 'https:'), sameSite: 'lax', path: '/', maxAge: SESSION_SECONDS });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return apiError(error); }
}
