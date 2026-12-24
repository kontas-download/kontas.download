import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db';
// Current parameters (OWASP minimum for scrypt). Hashes made with the weaker, briefly used SHORT_SCRYPT are still accepted and upgraded on login.
const STRONG_SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SHORT_SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_SECONDS = 14 * 24 * 60 * 60;
export type SessionUser = { id: number; email: string; name: string; role: string };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await new Promise<Buffer>((resolve, reject) => crypto.scrypt(password, salt, 64, STRONG_SCRYPT, (err, result) => err ? reject(err) : resolve(result)));
  return ['scrypt', salt, key.toString('hex')].join(':');
}

export async function verifyPasswordDetail(password: string, stored: string): Promise<{ valid: boolean; needsRehash: boolean }> {
  try {
    const parts = stored.split(':');
    if (parts[0] === 'scrypt' && parts.length === 3) {
      if (!/^[a-f0-9]{32}$/.test(parts[1]) || !/^[a-f0-9]{128}$/.test(parts[2])) return { valid: false, needsRehash: false };
      const expected = Buffer.from(parts[2], 'hex');
      // 1. Current parameters
      const keyStrong = await new Promise<Buffer>((resolve, reject) => crypto.scrypt(password, parts[1], 64, STRONG_SCRYPT, (err, result) => err ? reject(err) : resolve(result)));
      if (crypto.timingSafeEqual(keyStrong, expected)) return { valid: true, needsRehash: false };

      // 2. Weaker parameters used by a recent release: valid, but rehash with the current ones
      const keyShort = await new Promise<Buffer>((resolve, reject) => crypto.scrypt(password, parts[1], 64, SHORT_SCRYPT, (err, result) => err ? reject(err) : resolve(result)));
      if (crypto.timingSafeEqual(keyShort, expected)) return { valid: true, needsRehash: true };

      return { valid: false, needsRehash: false };
    }
    // Compatibility only: rehash legacy credentials immediately after a successful login.
    if (parts.length !== 2 || !/^[a-f0-9]{64}$/.test(parts[1])) return { valid: false, needsRehash: false };
    const key = crypto.createHash('sha256').update(parts[0] + password).digest();
    return { valid: crypto.timingSafeEqual(key, Buffer.from(parts[1], 'hex')), needsRehash: true };
  } catch { return { valid: false, needsRehash: false }; }
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const { valid } = await verifyPasswordDetail(password, stored);
  return valid;
}
/** Counts one try for the key (an e-mail, or a key no e-mail can be). False when the limit of the period is used up; success deletes the row. */
export function countAttempt(db: Database.Database, key: string, limit = 10, period = 15 * 60 * 1000, now = Date.now()): boolean {
  return db.transaction(() => {
    db.prepare('DELETE FROM LoginAttempt WHERE resetAt <= ?').run(now);
    const attempt = db.prepare('SELECT attempts FROM LoginAttempt WHERE email = ?').get(key) as { attempts: number } | undefined;
    if (attempt && attempt.attempts >= limit) return false;
    db.prepare('INSERT INTO LoginAttempt (email, attempts, resetAt) VALUES (?, 1, ?) ON CONFLICT(email) DO UPDATE SET attempts = attempts + 1').run(key, now + period);
    return true;
  }).immediate();
}
function digest(token: string) { return crypto.createHash('sha256').update(token).digest('hex'); }
export function createSessionToken(user: { id: number }): string {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM AuthSession WHERE expiresAt <= ?').run(Date.now());
  db.prepare('INSERT INTO AuthSession (tokenHash, userId, expiresAt) VALUES (?, ?, ?)').run(digest(token), user.id, Date.now() + SESSION_SECONDS * 1000);
  return token;
}
export function verifySessionToken(token: string): SessionUser | null {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  // A disabled user loses every existing session at once, even before the session rows are deleted.
  return getDb().prepare('SELECT u.id, u.email, u.name, u.role FROM AuthSession s JOIN User u ON u.id = s.userId WHERE s.tokenHash = ? AND s.expiresAt > ? AND u.disabledAt IS NULL').get(digest(token), Date.now()) as SessionUser | undefined || null;
}
export function revokeSession(token: string) {
  getDb().prepare('DELETE FROM AuthSession WHERE tokenHash = ?').run(digest(token));
}
// Ends every session of a user, optionally keeping the one the request came from.
export function revokeUserSessions(userId: number, keepToken = '') {
  getDb().prepare('DELETE FROM AuthSession WHERE userId = ? AND tokenHash <> ?').run(userId, keepToken ? digest(keepToken) : '');
}
