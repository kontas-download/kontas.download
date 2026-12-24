import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { EU_VAT_PREFIXES, normalizedVat } from './tax-codes';

// Validity of a counterparty's VAT code in VIES, the register search of the European Commission. Every answer is stored (code, date,
// result, consultation number), so the state of the code at the time of a 0 % supply can be shown later. A service that does not
// answer is an error, never "not valid". The network call is injected, so tests do not reach the network.
export const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
export type ViesFetcher = (body: Record<string, string>) => Promise<unknown>;
export interface ViesCheck { id: number; vatCode: string; valid: number; name: string | null; address: string | null; consultationNumber: string | null; requesterVatCode: string | null; checkedAt: string }

const VERSION = '2026-12-vies-v1';
export function migrateVies(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS ViesCheck(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        vatCode TEXT NOT NULL,
        valid INTEGER NOT NULL CHECK(valid IN (0,1)),
        name TEXT, address TEXT, consultationNumber TEXT, requesterVatCode TEXT,
        checkedAt TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ViesCheck_code ON ViesCheck(companyId, vatCode, id);`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  })();
}

const defaultFetcher: ViesFetcher = async body => {
  const res = await fetch(VIES_URL, { method: 'POST', signal: AbortSignal.timeout(20_000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  return res.json();
};

/** The code as VIES wants it: country prefix and number. Null when the code has no EU prefix. */
export function splitVat(value: unknown): { country: string; number: string } | null {
  const vat = normalizedVat({ vatCode: typeof value === 'string' ? value : '', country: '' }).replace(/[^A-Z0-9+*]/g, '');
  const country = vat.slice(0, 2), number = vat.slice(2);
  return (country === 'LT' || EU_VAT_PREFIXES.has(country)) && /^[A-Z0-9+*]{2,12}$/.test(number) ? { country, number } : null;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim() !== '---' ? v.trim().slice(0, 500) : null);
const errorCode = (r: Record<string, unknown>) => String((r.errorWrappers as { error?: unknown }[] | undefined)?.[0]?.error ?? '');

export async function checkVies(db: Database.Database, companyId: number, vatCode: unknown, deps: { fetcher?: ViesFetcher; now?: () => Date } = {}): Promise<ViesCheck> {
  const target = splitVat(vatCode);
  if (!target) throw new HttpError(400, 'VIES tikrina tik ES šalių PVM kodus su šalies raidėmis, pvz., LV40000000000');
  // The company's own VAT code makes VIES return a consultation number. A company that is not a VAT payer asks without it.
  const company = db.prepare("SELECT vatCode, COALESCE(taxMode, CASE WHEN isVatPayer=1 THEN 'STANDARD_VAT' ELSE 'NON_VAT' END) mode FROM Company WHERE id=?").get(companyId) as { vatCode: string | null; mode: string } | undefined;
  const requester = company && company.mode !== 'NON_VAT' ? splitVat(company.vatCode) : null;
  const fetcher = deps.fetcher ?? defaultFetcher;
  const ask = async (withRequester: boolean) => {
    let raw: unknown;
    try {
      raw = await fetcher({ countryCode: target.country, vatNumber: target.number, ...(withRequester && requester ? { requesterMemberStateCode: requester.country, requesterNumber: requester.number } : {}) });
    } catch { throw new HttpError(503, 'VIES tarnyba neatsako. Pabandykite vėliau'); }
    return (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  };
  let answer = await ask(true), asked = requester;
  if (requester && errorCode(answer) === 'INVALID_REQUESTER_INFO') { answer = await ask(false); asked = null; }
  if (errorCode(answer) === 'INVALID_INPUT') throw new HttpError(400, 'VIES nepriima tokio PVM kodo: patikrinkite šalies raides ir numerį');
  // MS_UNAVAILABLE, TIMEOUT, MS_MAX_CONCURRENT_REQ and the like: the register of the country did not answer.
  if (typeof answer.valid !== 'boolean') throw new HttpError(503, 'VIES tarnyba neatsako. Pabandykite vėliau');
  const code = target.country + target.number;
  const id = db.prepare('INSERT INTO ViesCheck(companyId,vatCode,valid,name,address,consultationNumber,requesterVatCode,checkedAt) VALUES(?,?,?,?,?,?,?,?)')
    .run(companyId, code, answer.valid ? 1 : 0, text(answer.name), text(answer.address), text(answer.requestIdentifier), asked ? asked.country + asked.number : null, (deps.now?.() ?? new Date()).toISOString()).lastInsertRowid;
  return db.prepare('SELECT id,vatCode,valid,name,address,consultationNumber,requesterVatCode,checkedAt FROM ViesCheck WHERE id=?').get(id) as ViesCheck;
}

export function viesHistory(db: Database.Database, companyId: number, vatCode: unknown): ViesCheck[] {
  const v = splitVat(vatCode);
  return v ? db.prepare('SELECT id,vatCode,valid,name,address,consultationNumber,requesterVatCode,checkedAt FROM ViesCheck WHERE companyId=? AND vatCode=? ORDER BY id DESC LIMIT 20').all(companyId, v.country + v.number) as ViesCheck[] : [];
}

/** Notes for the FR0564 draft: buyers whose code was not checked since the start of the period, or was found not valid. */
export function viesNotes(db: Database.Database, companyId: number, rows: { country: string; vatCode: string; customers: string[] }[], from: string): string[] {
  return rows.flatMap(r => {
    const code = r.country + r.vatCode, last = viesHistory(db, companyId, code)[0], who = `${r.customers.join(', ')} (${code})`;
    if (last && !last.valid) return [`${who}: VIES ${last.checkedAt.slice(0, 10)} PVM kodas negaliojo`];
    if (!last || last.checkedAt.slice(0, 10) < from) return [`${who}: PVM kodas šiam laikotarpiui VIES nepatikrintas (kontrahento kortelė, „Tikrinti VIES“)`];
    return [];
  });
}
