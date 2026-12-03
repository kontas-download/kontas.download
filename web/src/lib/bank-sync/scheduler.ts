import type Database from 'better-sqlite3';
import { todayVilnius } from '../dates';
import { appBaseUrl } from '../api-access';
import { notify } from '../automation';
import { syncAccount } from './index';
import type { FetchFn } from './types';

// Background bank sync: a tick every 30 minutes between 07:00 and 21:59 Vilnius time. An enabled account is read again when its last attempt
// (successful or not) is older than 6 hours, and at most 3 times per Vilnius day, because banks allow only a few unattended reads a day.
// A failed attempt (also a rate-limit answer) counts and moves lastSyncedAt, so it is not repeated sooner than 6 hours later.
export const MIN_SYNC_AGE_MS = 6 * 3_600_000;
export const MAX_BACKGROUND_SYNCS_PER_DAY = 3;
export const EXPIRY_WARNING_DAYS = 7;
const ENDED = ['EXPIRED', 'REVOKED', 'CLOSED', 'CANCELLED', 'INVALID'];

const vilniusHour = (now: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vilnius', hour: '2-digit', hour12: false }).format(now));

export function dueAccounts(db: Database.Database, now: Date) {
  const today = todayVilnius(now);
  const rows = db.prepare(`SELECT a.id, a.companyId, a.lastSyncedAt FROM BankApiAccount a
      JOIN BankApiSession s ON s.id=a.sessionRowId
      JOIN BankApiSettings b ON b.companyId=a.companyId AND b.provider=a.provider
      WHERE a.enabled=1 AND a.autoSync=1 AND b.enabled=1 AND s.status='AUTHORIZED' AND (s.validUntil IS NULL OR s.validUntil>?) ORDER BY a.id`).all(now.toISOString()) as { id: number; companyId: number; lastSyncedAt: string | null }[];
  const used = db.prepare("SELECT COUNT(*) n FROM AutomationRun WHERE job='bankSync' AND trigger='schedule' AND runDate=? AND companyId=? AND json_extract(detailsJson,'$.accountId')=?");
  return rows.filter(r => (!r.lastSyncedAt || now.getTime() - Date.parse(r.lastSyncedAt) >= MIN_SYNC_AGE_MS)
    && (used.get(today, r.companyId, r.id) as { n: number }).n < MAX_BACKGROUND_SYNCS_PER_DAY);
}

export async function runBankSyncTick(db: Database.Database, options: { now?: Date; fetch?: FetchFn } = {}) {
  const now = options.now ?? new Date();
  const hour = vilniusHour(now);
  if (hour < 7 || hour > 21) return [];
  const out: { accountId: number; ok: boolean; error?: string }[] = [];
  for (const a of dueAccounts(db, now)) {
    try {
      const r = await syncAccount(db, a.companyId, a.id, { trigger: 'schedule', now, fetch: options.fetch });
      out.push({ accountId: a.id, ok: r.ok, error: r.error });
    } catch (err) {
      // failure before the sync could log itself (for example an unreadable key): record it so it still counts against the daily limit
      const error = err instanceof Error ? err.message : String(err);
      db.prepare('UPDATE BankApiAccount SET lastSyncedAt=?, lastError=? WHERE id=?').run(now.toISOString(), error.slice(0, 500), a.id);
      db.prepare("INSERT INTO AutomationRun(companyId,job,runDate,status,message,detailsJson,trigger) VALUES(?,'bankSync',?,'ERROR',?,?,'schedule')").run(a.companyId, todayVilnius(now), error.slice(0, 500), JSON.stringify({ accountId: a.id }));
      out.push({ accountId: a.id, ok: false, error });
    }
  }
  return out;
}

type Send = (db: Database.Database, companyId: number, email: string, subject: string, body: string) => Promise<void>;

/** One letter per session when the consent is about to end (7 days) and one when it has ended; AutomationSent keeps them unique. */
export async function sendConsentNotices(db: Database.Database, options: { now?: Date; send?: Send } = {}) {
  const now = options.now ?? new Date();
  const send = options.send ?? notify;
  db.prepare("UPDATE BankApiSession SET status='EXPIRED' WHERE status='AUTHORIZED' AND validUntil IS NOT NULL AND validUntil<=?").run(now.toISOString());
  const horizon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * 86_400_000).toISOString();
  const sessions = db.prepare(`SELECT s.id, s.companyId, s.aspspName, s.status, s.validUntil, c.name company FROM BankApiSession s JOIN Company c ON c.id=s.companyId
      WHERE EXISTS(SELECT 1 FROM BankApiAccount a WHERE a.sessionRowId=s.id AND a.enabled=1)
      AND ((s.status='AUTHORIZED' AND s.validUntil IS NOT NULL AND s.validUntil<=?) OR s.status IN (${ENDED.map(() => '?').join(',')}))`).all(horizon, ...ENDED) as { id: number; companyId: number; aspspName: string; status: string; validUntil: string | null; company: string }[];
  const sent: string[] = [];
  for (const s of sessions) {
    const key = `bankConsent:${s.id}:${s.status === 'AUTHORIZED' ? 'soon' : 'ended'}`;
    if (db.prepare('SELECT 1 FROM AutomationSent WHERE companyId=? AND key=?').get(s.companyId, key)) continue;
    const email = (db.prepare('SELECT notifyEmail FROM AutomationSettings WHERE companyId=?').get(s.companyId) as { notifyEmail: string | null } | undefined)?.notifyEmail;
    if (!email) continue;
    const link = `${appBaseUrl(db)}/bank`;
    const until = s.validUntil ? s.validUntil.slice(0, 10) : '';
    const [subject, text] = s.status === 'AUTHORIZED'
      ? [`Banko sinchronizavimas – sutikimas baigiasi (${s.aspspName})`, `${s.company}: banko „${s.aspspName}“ sutikimas automatiniam išrašų gavimui galioja iki ${until}. Prieš tai prisijunkite prie banko iš naujo skiltyje „Bankas“, kad išrašai toliau būtų gaunami.\n${link}`]
      : [`Banko sinchronizavimas – sutikimas nebegalioja (${s.aspspName})`, `${s.company}: banko „${s.aspspName}“ sutikimas nebegalioja, automatinis išrašų gavimas sustojo. Prisijunkite prie banko iš naujo skiltyje „Bankas“.\n${link}`];
    try {
      await send(db, s.companyId, email, subject, text);
      db.prepare('INSERT OR IGNORE INTO AutomationSent(companyId,key) VALUES(?,?)').run(s.companyId, key);
      sent.push(key);
    } catch { /* retried at the next tick */ }
  }
  return sent;
}

export async function bankSyncTick(db: Database.Database) {
  await runBankSyncTick(db);
  await sendConsentNotices(db);
}
