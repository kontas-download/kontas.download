import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { decryptSecret, encryptSecret } from '../company-mail';
import { HttpError } from '../errors';
import { countAttempt, revokeUserSessions } from '../auth';
import { logUser } from '../users';
import { base32, matchStep } from './totp';
import { qrPath } from './qr';

type Who = { id: number; email: string };
type Row = { secretEncrypted: string; pendingEncrypted: string; enabledAt: string | null; lastStep: number };
export const RECOVERY_CODES = 10;
const WRONG_CODES = 10, DAY = 24 * 60 * 60 * 1000;
// Sign-in e-mails are trimmed, so a key that starts with a space can never be one.
const attemptKey = (userId: number) => ` two-factor:${userId}`;
// The secret is bound to the user; company secrets use positive numbers.
const seal = (secret: string, userId: number) => encryptSecret(secret, -userId);
const unseal = (value: string, userId: number) => decryptSecret(value, -userId);
const row = (db: Database.Database, userId: number) => db.prepare('SELECT secretEncrypted,pendingEncrypted,enabledAt,lastStep FROM UserTwoFactor WHERE userId=?').get(userId) as Row | undefined;
const hash = (code: string) => crypto.createHash('sha256').update(code).digest('hex');

export const twoFactorEnabled = (db: Database.Database, userId: number) => Boolean(row(db, userId)?.enabledAt);
export function twoFactorStatus(db: Database.Database, userId: number) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM UserRecoveryCode WHERE userId=?').get(userId) as { n: number };
  return { enabled: twoFactorEnabled(db, userId), recoveryCodesLeft: n };
}

/** Starts the setup: a new secret that counts only after confirmTwoFactor. */
export function startTwoFactor(db: Database.Database, user: Who) {
  if (twoFactorEnabled(db, user.id)) throw new HttpError(409, 'Dviejų veiksnių prisijungimas jau įjungtas');
  const secret = base32(crypto.randomBytes(20));
  db.prepare("INSERT INTO UserTwoFactor(userId,pendingEncrypted) VALUES(?,?) ON CONFLICT(userId) DO UPDATE SET pendingEncrypted=excluded.pendingEncrypted").run(user.id, seal(secret, user.id));
  const issuer = 'kontas.download';
  return { secret, qr: qrPath(`otpauth://totp/${encodeURIComponent(`${issuer}:${user.email}`)}?secret=${secret}&issuer=${issuer}`) };
}
function newRecoveryCodes(db: Database.Database, userId: number): string[] {
  const codes = Array.from({ length: RECOVERY_CODES }, () => base32(crypto.randomBytes(10)));
  db.prepare('DELETE FROM UserRecoveryCode WHERE userId=?').run(userId);
  for (const code of codes) db.prepare('INSERT INTO UserRecoveryCode(codeHash,userId) VALUES(?,?)').run(hash(code), userId);
  return codes.map(code => code.match(/.{4}/g)!.join('-'));
}
/** Turns the second step on after a right code; other sessions of the user end. The recovery codes are returned only here. */
export function confirmTwoFactor(db: Database.Database, user: Who, code: string, currentToken: string, now = Date.now()): string[] {
  return db.transaction(() => {
    const state = row(db, user.id);
    if (state?.enabledAt) throw new HttpError(409, 'Dviejų veiksnių prisijungimas jau įjungtas');
    if (!state?.pendingEncrypted) throw new HttpError(409, 'Pradėkite įjungimą iš naujo');
    const step = matchStep(unseal(state.pendingEncrypted, user.id), code.replace(/\s/g, ''), now);
    if (step === null) throw new HttpError(400, 'Kodas neteisingas. Patikrinkite, ar telefono laikas tikslus.');
    db.prepare("UPDATE UserTwoFactor SET secretEncrypted=pendingEncrypted, pendingEncrypted='', enabledAt=?, lastStep=? WHERE userId=?").run(new Date(now).toISOString(), step, user.id);
    const codes = newRecoveryCodes(db, user.id);
    revokeUserSessions(user.id, currentToken);
    logUser(db, user.id, user, 'TWO_FACTOR_ON');
    return codes;
  }).immediate();
}

/**
 * Checks the second step: a code of the app or a recovery code, each usable once. Codes are short, so wrong ones are limited for a day;
 * recovery codes are long and keep working, so someone who knows the password cannot lock the user out.
 */
export function checkSecondStep(db: Database.Database, user: Who, input: unknown, now = Date.now()): 'OK' | 'WRONG' | 'LIMIT' {
  const code = typeof input === 'string' && input.length <= 100 ? input.replace(/[\s-]/g, '').toUpperCase() : '';
  return db.transaction(() => {
    if (/^[A-Z2-7]{16}$/.test(code)) {
      if (!db.prepare('DELETE FROM UserRecoveryCode WHERE codeHash=? AND userId=?').run(hash(code), user.id).changes) return 'WRONG';
      logUser(db, user.id, user, 'RECOVERY_CODE');
      return 'OK';
    }
    if (!/^\d{6}$/.test(code)) return 'WRONG';
    if (!countAttempt(db, attemptKey(user.id), WRONG_CODES, DAY, now)) return 'LIMIT';
    const state = row(db, user.id)!;
    const step = matchStep(unseal(state.secretEncrypted, user.id), code, now, state.lastStep);
    if (step === null) { logUser(db, user.id, user, 'TWO_FACTOR_WRONG'); return 'WRONG'; }
    db.prepare('UPDATE UserTwoFactor SET lastStep=? WHERE userId=?').run(step, user.id);
    db.prepare('DELETE FROM LoginAttempt WHERE email=?').run(attemptKey(user.id));
    return 'OK';
  }).immediate();
}
export function requireSecondStep(db: Database.Database, user: Who, code: unknown, now = Date.now()) {
  if (!twoFactorEnabled(db, user.id)) throw new HttpError(409, 'Dviejų veiksnių prisijungimas neįjungtas');
  const result = checkSecondStep(db, user, code, now);
  if (result === 'LIMIT') throw new HttpError(429, 'Per daug neteisingų kodų. Naudokite atkūrimo kodą arba bandykite po paros.');
  if (result === 'WRONG') throw new HttpError(400, 'Kodas neteisingas. Patikrinkite, ar telefono laikas tikslus.');
}
export function replaceRecoveryCodes(db: Database.Database, user: Who): string[] {
  return db.transaction(() => { const codes = newRecoveryCodes(db, user.id); logUser(db, user.id, user, 'RECOVERY_CODES_NEW'); return codes; }).immediate();
}
/** Turns the second step off: by the user, or by an administrator (actorId) for a colleague who lost the phone. */
export function removeTwoFactor(db: Database.Database, actorId: number, user: Who) {
  db.transaction(() => {
    if (!twoFactorEnabled(db, user.id)) throw new HttpError(409, 'Dviejų veiksnių prisijungimas neįjungtas');
    db.prepare('DELETE FROM UserTwoFactor WHERE userId=?').run(user.id);
    db.prepare('DELETE FROM UserRecoveryCode WHERE userId=?').run(user.id);
    db.prepare('DELETE FROM LoginAttempt WHERE email=?').run(attemptKey(user.id));
    logUser(db, actorId, user, 'TWO_FACTOR_OFF');
  }).immediate();
}
