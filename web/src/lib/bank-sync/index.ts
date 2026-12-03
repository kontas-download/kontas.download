import type Database from 'better-sqlite3';
import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from '../errors';
import { decryptSecret } from '../company-mail';
import { appBaseUrl } from '../api-access';
import { todayVilnius } from '../dates';
import type { ParsedRow } from '../bank-import';
import { enableBanking } from './enablebanking';
import { counterpartyFromDetails } from './counterparty';
import { bankClassifier, ledgerAccountFor } from '../bank-rules';
import { BankSyncError } from './types';
import type { BankSyncProvider, FetchFn, PsuHeaders, ProviderContext } from './types';

export { BankSyncError } from './types';
export type { BankSyncProvider, FetchFn, PsuHeaders } from './types';

// Provider registry: add a provider here (and its implementation file) to offer another bank connection.
export const PROVIDERS: Record<string, BankSyncProvider> = { [enableBanking.id]: enableBanking };
export const STATE_TTL_MS = 30 * 60 * 1000;
const OVERLAP_DAYS = 5;
const BATCH_PREFIX = 'sync:';

export function getProvider(id: unknown): BankSyncProvider {
  const provider = typeof id === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : undefined;
  if (!provider) throw new HttpError(404, 'Nežinomas banko jungties tiekėjas');
  return provider;
}

export interface SyncOptions { fetch?: FetchFn; now?: Date }
export interface BankApiSettings { companyId: number; provider: string; applicationId: string; privateKeyEncrypted: string; environment: string; enabled: number }

export function getBankApiSettings(db: Database.Database, companyId: number, provider: string) {
  return db.prepare('SELECT * FROM BankApiSettings WHERE companyId=? AND provider=?').get(companyId, provider) as BankApiSettings | undefined;
}

function context(db: Database.Database, companyId: number, provider: BankSyncProvider, options: SyncOptions & { psu?: PsuHeaders }): ProviderContext {
  const settings = getBankApiSettings(db, companyId, provider.id);
  if (!settings?.applicationId || !settings.privateKeyEncrypted) throw new HttpError(400, 'Pirmiausia įveskite programos ID ir privatų raktą');
  const privateKey = decryptSecret(settings.privateKeyEncrypted, companyId, 'Nepavyko nuskaityti išsaugoto banko API rakto. Patikrinkite šifravimo raktą.');
  return { applicationId: settings.applicationId, privateKey, environment: settings.environment, now: options.now ?? new Date(), fetch: options.fetch, psu: options.psu };
}

/** Provider failures reach the user as 502 with the bank's own message; everything else is passed on untouched. */
async function guard<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (err) { if (err instanceof BankSyncError) throw new HttpError(502, `Bankas: ${err.message}`); throw err; }
}

export function redirectUrl(db: Database.Database, provider: BankSyncProvider) {
  const base = appBaseUrl(db);
  if (!base) throw new HttpError(400, 'Nustatykite programos adresą (Nustatymai), kad bankas galėtų grąžinti naudotoją');
  return `${base}/api/bank/connect/${provider.id}/callback`;
}

export function listInstitutions(db: Database.Database, companyId: number, provider: BankSyncProvider, options: SyncOptions = {}, country = 'LT') {
  return guard(() => provider.listInstitutions(context(db, companyId, provider, options), country));
}

export async function startAuthorization(db: Database.Database, companyId: number, provider: BankSyncProvider, input: { name: string; country: string }, options: SyncOptions = {}) {
  const institution = String(input.name || '').trim(), country = String(input.country || '').trim().toUpperCase();
  if (!institution || !/^[A-Z]{2}$/.test(country)) throw new HttpError(400, 'Pasirinkite banką');
  const redirect = redirectUrl(db, provider);
  const ctx = context(db, companyId, provider, options);
  const state = randomBytes(32).toString('hex');
  const { url } = await guard(() => provider.startAuthorization(ctx, { institution, country, state, redirectUrl: redirect }));
  db.prepare('INSERT INTO BankApiAuthState(state,companyId,provider,aspspName,aspspCountry,createdAt) VALUES(?,?,?,?,?,?)').run(state, companyId, provider.id, institution, country, ctx.now.toISOString());
  return { url, state };
}

const addDays = (date: string, days: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

export async function completeAuthorization(db: Database.Database, companyId: number, provider: BankSyncProvider, code: string, state: string, options: SyncOptions = {}) {
  if (!code || !state) throw new HttpError(400, 'Trūksta banko grąžintų duomenų');
  const row = db.prepare('SELECT * FROM BankApiAuthState WHERE state=?').get(state) as { companyId: number; provider: string; aspspName: string; aspspCountry: string; createdAt: string } | undefined;
  if (!row || row.provider !== provider.id) throw new HttpError(400, 'Neteisinga arba jau panaudota prisijungimo nuoroda');
  db.prepare('DELETE FROM BankApiAuthState WHERE state=?').run(state); // single use, whatever the outcome
  if (row.companyId !== companyId) throw new HttpError(403, 'Prisijungimas pradėtas kitai įmonei');
  const ctx = context(db, companyId, provider, options);
  if (ctx.now.getTime() - Date.parse(row.createdAt) > STATE_TTL_MS) throw new HttpError(400, 'Prisijungimo nuoroda nebegalioja; pradėkite iš naujo');
  const session = await guard(() => provider.completeAuthorization(ctx, code));
  const today = todayVilnius(ctx.now);
  const latest = db.prepare('SELECT MAX(date(date)) d FROM BankTransaction WHERE companyId=? AND accountingBankInternalName=?');
  return db.transaction(() => {
    db.prepare('INSERT INTO BankApiSession(companyId,provider,sessionId,aspspName,aspspCountry,validUntil,status) VALUES(?,?,?,?,?,?,?) ON CONFLICT(provider,sessionId) DO UPDATE SET status=excluded.status,validUntil=excluded.validUntil')
      .run(companyId, provider.id, session.sessionId, row.aspspName, row.aspspCountry, session.validUntil, 'AUTHORIZED');
    const sessionRowId = (db.prepare('SELECT id FROM BankApiSession WHERE provider=? AND sessionId=?').get(provider.id, session.sessionId) as { id: number }).id;
    const upsert = db.prepare('INSERT INTO BankApiAccount(companyId,provider,sessionRowId,uid,iban,currency,name,syncFrom,ledgerAccount) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(companyId,provider,uid) DO UPDATE SET sessionRowId=excluded.sessionRowId,iban=excluded.iban,currency=excluded.currency,name=excluded.name,lastError=NULL');
    // The account uid changes with every consent: a renewed account is recognised by IBAN and currency and keeps its switches and progress.
    const known = db.prepare("SELECT id FROM BankApiAccount WHERE companyId=? AND provider=? AND iban=? AND COALESCE(currency,'')=? ORDER BY enabled DESC, id DESC");
    const renew = db.prepare('UPDATE BankApiAccount SET uid=?,sessionRowId=?,name=?,lastError=NULL WHERE id=?');
    for (const a of session.accounts) {
      const previous = a.iban ? known.get(companyId, provider.id, a.iban, a.currency ?? '') as { id: number } | undefined : undefined;
      if (previous) { renew.run(a.uid, sessionRowId, a.name, previous.id); continue; }
      // default start: the day after the newest transaction already stored for this IBAN, else the last 89 days
      const last = a.iban ? (latest.get(companyId, a.iban) as { d: string | null }).d : null;
      upsert.run(companyId, provider.id, sessionRowId, a.uid, a.iban, a.currency, a.name, last ? addDays(last, 1) : addDays(today, -89), ledgerAccountFor(db, a.iban));
    }
    db.prepare("DELETE FROM BankApiSession WHERE companyId=? AND provider=? AND status<>'AUTHORIZED' AND id NOT IN (SELECT sessionRowId FROM BankApiAccount)").run(companyId, provider.id);
    return { sessionRowId, accounts: session.accounts.length };
  })();
}

export interface SyncResult { ok: boolean; accountId: number; fetched: number; inserted: number; duplicates: number; overlap: number; overlapRows: { date: string; sum: number; clientName: string }[]; warnings: string[]; availableFrom?: string | null; error?: string }

export async function syncAccount(db: Database.Database, companyId: number, accountId: number, options: SyncOptions & { psuHeaders?: PsuHeaders; trigger?: 'schedule' | 'manual'; /** One-off load of these days; the progress and state of the regular synchronization stay as they are. */ period?: { from: string; to: string } } = {}): Promise<SyncResult> {
  const account = db.prepare('SELECT a.*, s.aspspName, s.status sessionStatus, s.validUntil sessionValidUntil FROM BankApiAccount a JOIN BankApiSession s ON s.id=a.sessionRowId WHERE a.id=? AND a.companyId=?').get(accountId, companyId) as any;
  if (!account) throw new HttpError(404, 'Sąskaita nerasta');
  const provider = getProvider(account.provider);
  const ctx = context(db, companyId, provider, { ...options, psu: options.psuHeaders });
  const now = ctx.now;
  const today = todayVilnius(now);
  const result: SyncResult = { ok: false, accountId, fetched: 0, inserted: 0, duplicates: 0, overlap: 0, overlapRows: [], warnings: [] };
  const finish = (error?: string) => {
    result.ok = !error; result.error = error;
    if (!options.period) db.prepare('UPDATE BankApiAccount SET lastSyncedAt=?, lastError=? WHERE id=?').run(now.toISOString(), error ?? null, accountId);
    db.prepare('INSERT INTO AutomationRun(companyId,job,runDate,status,message,detailsJson,trigger) VALUES(?,?,?,?,?,?,?)')
      .run(companyId, 'bankSync', today, error ? 'ERROR' : 'OK', error ?? `${account.iban}: nauji ${result.inserted}, dublikatai ${result.duplicates}, sutapo ${result.overlap}`, JSON.stringify({ provider: provider.id, iban: account.iban, ...result }), options.trigger ?? 'schedule');
    return result;
  };
  if (account.sessionStatus !== 'AUTHORIZED') return finish('Banko sesija nebegalioja; prisijunkite prie banko iš naujo');
  if (account.sessionValidUntil && Date.parse(account.sessionValidUntil) < now.getTime()) {
    db.prepare("UPDATE BankApiSession SET status='EXPIRED' WHERE id=?").run(account.sessionRowId);
    return finish('Banko sesija baigė galioti; prisijunkite prie banko iš naujo');
  }
  let dateFrom: string = account.syncFrom || addDays(today, -89);
  if (account.lastBookingDate) { const back = addDays(account.lastBookingDate, -OVERLAP_DAYS); if (back > dateFrom) dateFrom = back; }
  if (dateFrom > today) dateFrom = today;
  let dateTo = today;
  if (options.period) { dateFrom = options.period.from; if (options.period.to < today) dateTo = options.period.to; }
  let fetched: Awaited<ReturnType<BankSyncProvider['fetchTransactions']>>;
  try {
    fetched = await provider.fetchTransactions(ctx, { uid: account.uid, iban: account.iban }, dateFrom, dateTo);
  } catch (err) {
    if (!(err instanceof BankSyncError)) throw err;
    if (err.expired) db.prepare("UPDATE BankApiSession SET status='EXPIRED' WHERE id=?").run(account.sessionRowId);
    return finish(err.message);
  }
  const { rows } = fetched;
  // the row key is already fixed, so a name taken from the details never makes a duplicate
  for (const r of rows) if (!r.clientName) r.clientName = counterpartyFromDetails(r.details, r.sum, account.aspspName);
  result.fetched = fetched.fetched; result.warnings = fetched.warnings; result.availableFrom = fetched.availableFrom;
  const existing = new Set((db.prepare('SELECT importHash FROM BankTransaction WHERE companyId=? AND importHash IS NOT NULL').all(companyId) as { importHash: string }[]).map(r => r.importHash));
  const seen = new Set<string>();
  const fresh = rows.filter(r => { if (existing.has(r.hash) || seen.has(r.hash)) return false; seen.add(r.hash); return true; });
  result.duplicates = rows.length - fresh.length;
  // Same date+amount as a row from another source (camt/CSV/legacy) is probably the same booking: skip and report it (same rule as the file import).
  const toInsert: ParsedRow[] = [];
  if (fresh.length) {
    const dates = fresh.map(r => r.date).sort();
    const known = new Map<string, number>();
    const query = db.prepare('SELECT date(date) d, ROUND(sum*100) c, COUNT(*) n FROM BankTransaction WHERE companyId=? AND date(date)>=? AND date(date)<=? AND (importBatch IS NULL OR importBatch NOT LIKE ?) GROUP BY d, c');
    for (const r of query.all(companyId, dates[0], dates[dates.length - 1], BATCH_PREFIX + '%') as { d: string; c: number; n: number }[]) known.set(`${r.d}|${r.c}`, r.n);
    for (const r of fresh) {
      const key = `${r.date}|${Math.round(r.sum * 100)}`; const left = known.get(key) || 0;
      if (left > 0) { known.set(key, left - 1); result.overlap++; result.overlapRows.push({ date: r.date, sum: r.sum, clientName: r.clientName }); } else toInsert.push(r);
    }
  }
  const batch = `${BATCH_PREFIX}${provider.id}:${randomUUID()}`;
  const insert = db.prepare("INSERT INTO BankTransaction(companyId,date,number,clientName,sum,correspondenceAccountCode,counterAccount,accountingBankInternalName,notes,importHash,importBatch) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  const classify = bankClassifier(db, companyId);
  db.transaction(() => { for (const r of toInsert) insert.run(companyId, r.date, r.reference || null, r.clientName || null, r.sum, account.ledgerAccount, classify({ sum: r.sum, clientName: r.clientName, notes: r.details, counterIban: r.counterIban }), account.iban, r.details || null, r.hash, batch); })();
  result.inserted = toInsert.length;
  const maxBooked = rows.map(r => r.date).sort().pop();
  if (!options.period && maxBooked && (!account.lastBookingDate || maxBooked > account.lastBookingDate)) db.prepare('UPDATE BankApiAccount SET lastBookingDate=? WHERE id=?').run(maxBooked, accountId);
  return finish();
}

function sessionRow(db: Database.Database, companyId: number, provider: BankSyncProvider, id: number) {
  const row = db.prepare('SELECT sessionId FROM BankApiSession WHERE id=? AND companyId=? AND provider=?').get(id, companyId, provider.id) as { sessionId: string } | undefined;
  if (!row) throw new HttpError(404, 'Sesija nerasta');
  return row;
}

/** Checks the session at the bank; a session that is no longer AUTHORIZED is marked so the UI can ask to reconnect. */
export async function refreshSessionStatus(db: Database.Database, companyId: number, provider: BankSyncProvider, sessionRowId: number, options: SyncOptions = {}) {
  const row = sessionRow(db, companyId, provider, sessionRowId);
  const ctx = context(db, companyId, provider, options);
  let status: string;
  try { status = await provider.sessionStatus(ctx, row.sessionId); }
  catch (err) { if (err instanceof BankSyncError && err.expired) status = 'EXPIRED'; else return guard(() => Promise.reject(err)); }
  db.prepare('UPDATE BankApiSession SET status=? WHERE id=?').run(status, sessionRowId);
  return status;
}

export async function deleteSession(db: Database.Database, companyId: number, provider: BankSyncProvider, sessionRowId: number, options: SyncOptions = {}) {
  const row = sessionRow(db, companyId, provider, sessionRowId);
  const ctx = context(db, companyId, provider, options);
  // a consent that is already gone at the bank is not an error
  try { await provider.revoke(ctx, row.sessionId); }
  catch (err) { if (!(err instanceof BankSyncError) || (![404, 401, 403].includes(err.status) && !err.expired)) await guard(() => Promise.reject(err)); }
  db.prepare('DELETE FROM BankApiSession WHERE id=?').run(sessionRowId); // accounts go with it; imported transactions stay
}
