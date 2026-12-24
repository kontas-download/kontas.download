import { createPrivateKey, X509Certificate } from 'node:crypto';
import type Database from 'better-sqlite3';
import { decryptSecret, encryptSecret } from '../company-mail';
import { HttpError } from '../errors';
import { createRequest } from './csr';

export const IMAS_ENVIRONMENTS = ['OFF', 'DEMO', 'PRODUCTION'] as const;
export type ImasEnvironment = (typeof IMAS_ENVIRONMENTS)[number];
export interface PublicImas { environment: ImasEnvironment; csr: string | null; hasCertificate: boolean; validTo: string | null; expired: boolean; lastCheckedAt: string | null; lastError: string | null }
export interface ImasAccess { environment: 'DEMO' | 'PRODUCTION'; key: string; cert: string }
type Row = { pendingKeyEncrypted: string; pendingCsr: string; keyEncrypted: string; certificate: string; validTo: string | null; environment: ImasEnvironment; lastCheckedAt: string | null; lastError: string | null };

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const row = (db: Database.Database, companyId: number) => db.prepare('SELECT * FROM ImasCertificate WHERE companyId=?').get(companyId) as Row | undefined;
const isExpired = (validTo: string | null, now: number) => Boolean(validTo) && Date.parse(validTo!) <= now;

/** What the screen may know: never the private keys. */
export function imasSettings(db: Database.Database, companyId: number, now = Date.now()): PublicImas {
  const r = row(db, companyId);
  return { environment: r?.environment ?? 'OFF', csr: r?.pendingCsr || null, hasCertificate: Boolean(r?.certificate), validTo: r?.validTo ?? null, expired: isExpired(r?.validTo ?? null, now), lastCheckedAt: r?.lastCheckedAt ?? null, lastError: r?.lastError ?? null };
}

/** Makes the key and the request. A request already made is returned again: a certificate ordered with it fits only its own key. */
export function requestCertificate(db: Database.Database, companyId: number): PublicImas {
  if (!row(db, companyId)?.pendingCsr) {
    const company = db.prepare('SELECT name, code FROM Company WHERE id=?').get(companyId) as { name: string; code: string | null };
    const code = (company.code ?? '').trim();
    if (!code) throw new HttpError(400, 'Įmonės kortelėje nenurodytas įmonės kodas');
    const made = createRequest({ name: company.name, code });
    db.prepare(`INSERT INTO ImasCertificate(companyId,pendingKeyEncrypted,pendingCsr) VALUES(?,?,?)
      ON CONFLICT(companyId) DO UPDATE SET pendingKeyEncrypted=excluded.pendingKeyEncrypted,pendingCsr=excluded.pendingCsr,updatedAt=${NOW}`).run(companyId, encryptSecret(made.privateKey, companyId), made.csr);
  }
  return imasSettings(db, companyId);
}

/** Takes the certificate downloaded from i.MAS (.crt, DER or PEM). It must belong to the key made here. */
export function saveCertificate(db: Database.Database, companyId: number, file: unknown, now = Date.now()): PublicImas {
  if (typeof file !== 'string' || !file || file.length > 40_000) throw new HttpError(400, 'Failas nėra sertifikatas (.crt)');
  let cert: X509Certificate;
  try { cert = new X509Certificate(Buffer.from(file, 'base64')); } catch { throw new HttpError(400, 'Failas nėra sertifikatas (.crt)'); }
  const r = row(db, companyId);
  const encrypted = [r?.pendingKeyEncrypted, r?.keyEncrypted].find(k => k && cert.checkPrivateKey(createPrivateKey(decryptSecret(k, companyId))));
  if (!encrypted) throw new HttpError(400, 'Sertifikatas išduotas ne pagal šioje programoje parengtą užklausą');
  const validTo = new Date(cert.validTo).toISOString();
  if (isExpired(validTo, now)) throw new HttpError(400, 'Sertifikato galiojimas pasibaigęs');
  const used = encrypted === r!.pendingKeyEncrypted;
  db.prepare(`UPDATE ImasCertificate SET keyEncrypted=?,certificate=?,validTo=?,pendingKeyEncrypted=?,pendingCsr=?,lastCheckedAt=NULL,lastError=NULL,updatedAt=${NOW} WHERE companyId=?`)
    .run(encrypted, cert.toString(), validTo, used ? '' : r!.pendingKeyEncrypted, used ? '' : r!.pendingCsr, companyId);
  return imasSettings(db, companyId, now);
}

export function setImasEnvironment(db: Database.Database, companyId: number, value: unknown): PublicImas {
  if (!(IMAS_ENVIRONMENTS as readonly unknown[]).includes(value)) throw new HttpError(400, 'Neteisinga aplinka');
  if (value !== 'OFF' && !row(db, companyId)?.certificate) throw new HttpError(400, 'Pirmiausia įkelkite i.MAS sertifikatą');
  db.prepare(`UPDATE ImasCertificate SET environment=?,lastCheckedAt=NULL,lastError=NULL,updatedAt=${NOW} WHERE companyId=?`).run(value, companyId);
  return imasSettings(db, companyId);
}

/** Removes the certificate and both keys. The transfer log stays. */
export function removeImas(db: Database.Database, companyId: number): PublicImas {
  db.prepare('DELETE FROM ImasCertificate WHERE companyId=?').run(companyId);
  return imasSettings(db, companyId);
}

export function imasAccess(db: Database.Database, companyId: number, now = Date.now()): ImasAccess {
  const r = row(db, companyId);
  if (!r?.certificate) throw new HttpError(400, 'i.MAS sertifikatas neįkeltas: Nustatymai → Prijungimai');
  if (r.environment === 'OFF') throw new HttpError(400, 'Siuntimas išjungtas: įjunkite jį Nustatymai → Prijungimai');
  if (isExpired(r.validTo, now)) throw new HttpError(400, 'Sertifikato galiojimas pasibaigęs');
  return { environment: r.environment, key: decryptSecret(r.keyEncrypted, companyId), cert: r.certificate };
}

export function recordImasCheck(db: Database.Database, companyId: number, problem: string | null): PublicImas {
  db.prepare(`UPDATE ImasCertificate SET lastError=?,lastCheckedAt=${NOW} WHERE companyId=?`).run(problem, companyId);
  return imasSettings(db, companyId);
}
