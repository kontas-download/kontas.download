import type Database from 'better-sqlite3';
import { listCredentials } from './api-access';

// WORKING: the last check or run succeeded. ON: switched on, nothing has confirmed it yet. INCOMPLETE: started, but not switched on.
export type ConnectionState = 'WORKING' | 'ON' | 'INCOMPLETE' | 'ERROR' | 'OFF';
export type ConnectionKey = 'mail' | 'inbox' | 'recognition' | 'bank' | 'VMI_EDS' | 'imas' | 'SODRA_EDAS';
export interface Connection { key: ConnectionKey; state: ConnectionState; error: string | null; href: string }

type Row = Record<string, string | number | null>;

/** Every connection of a company to an outside system with its state, for the settings page and the first-steps list. */
export function listConnections(db: Database.Database, companyId: number, now = Date.now()): Connection[] {
  const one = (sql: string) => db.prepare(sql).get(companyId) as Row | undefined;
  const out: Connection[] = [];
  const add = (key: ConnectionKey, state: ConnectionState, href: string, error: unknown = null) => out.push({ key, state, href, error: state === 'ERROR' && error ? String(error) : null });

  const mail = one('SELECT enabled FROM CompanyMailSettings WHERE companyId=?');
  add('mail', !mail ? 'OFF' : mail.enabled ? 'ON' : 'INCOMPLETE', '/settings/mail#smtp');

  const inbox = one('SELECT enabled,host,lastRunAt,lastError FROM CompanyDocumentInbox WHERE companyId=?');
  add('inbox', !inbox || (!inbox.enabled && !inbox.host) ? 'OFF' : !inbox.enabled ? 'INCOMPLETE' : inbox.lastError ? 'ERROR' : inbox.lastRunAt ? 'WORKING' : 'ON', '/settings/mail#inbox', inbox?.lastError);

  const rec = one("SELECT enabled, CASE provider WHEN 'POLLINATIONS' THEN pollinationsKeyEncrypted ELSE apiKeyEncrypted END AS secret FROM CompanyRecognitionSettings WHERE companyId=?");
  add('recognition', !rec?.secret ? 'OFF' : rec.enabled ? 'ON' : 'INCOMPLETE', '/settings/api#recognition');

  const bank = one('SELECT MAX(enabled) AS enabled, COUNT(*) AS n FROM BankApiSettings WHERE companyId=?');
  const accounts = db.prepare('SELECT a.lastError, a.lastSyncedAt, s.status, s.validUntil FROM BankApiAccount a JOIN BankApiSession s ON s.id=a.sessionRowId WHERE a.companyId=? AND a.enabled=1').all(companyId) as Row[];
  const expired = (a: Row) => Boolean(a.validUntil) && Date.parse(String(a.validUntil)) < now;
  const broken = accounts.find(a => a.lastError || expired(a) || a.status !== 'AUTHORIZED');
  add('bank', !bank?.n ? 'OFF' : !bank.enabled || !accounts.length ? 'INCOMPLETE' : broken ? 'ERROR' : accounts.every(a => a.lastSyncedAt) ? 'WORKING' : 'ON', '/settings/api#bank', broken?.lastError);

  const credentials = listCredentials(db, companyId);
  const credential = (key: 'VMI_EDS' | 'SODRA_EDAS', href: string) => {
    const c = credentials.find(x => x.provider === key);
    add(key, !c?.hasSecret || !c.username ? 'OFF' : c.lastError ? 'ERROR' : c.environment !== 'PRODUCTION' ? 'INCOMPLETE' : c.status === 'CONNECTED' ? 'WORKING' : 'ON', href, c?.lastError);
  };
  credential('VMI_EDS', '/settings/api#vmi');
  const imas = one('SELECT * FROM ImasCertificate WHERE companyId=?');
  const lapsed = Boolean(imas?.validTo) && Date.parse(String(imas!.validTo)) < now;
  add('imas', !imas ? 'OFF' : !imas.validTo ? 'INCOMPLETE' : lapsed || imas.lastError ? 'ERROR' : imas.environment === 'OFF' ? 'INCOMPLETE' : imas.lastCheckedAt ? 'WORKING' : 'ON', '/settings/api#imas', imas?.lastError);
  credential('SODRA_EDAS', '/settings/api#sodra');
  return out;
}

export interface FirstStep { key: 'requisites' | 'mail' | 'bank' | 'reports'; done: boolean; href: string; missing: string[] }

/** What a new company still has to set up: its own details, mail, bank and the reports it files. */
export function firstSteps(db: Database.Database, companyId: number): FirstStep[] {
  const c = db.prepare('SELECT name,code,address,bankIban,vatCode,isVatPayer FROM Company WHERE id=?').get(companyId) as Row;
  const filled = (v: unknown) => Boolean(String(v ?? '').trim());
  const missing = (['code', 'address', 'bankIban'] as string[]).filter(k => !filled(c[k]));
  if (c.isVatPayer && !filled(c.vatCode)) missing.push('vatCode');
  const connected = (key: ConnectionKey) => listConnections(db, companyId).some(x => x.key === key && (x.state === 'WORKING' || x.state === 'ON'));
  const has = (sql: string) => Boolean(db.prepare(sql).get(companyId));
  return [
    { key: 'requisites', done: missing.length === 0, href: `/companies?edit=${companyId}`, missing },
    { key: 'mail', done: connected('mail'), href: '/settings/mail', missing: [] },
    { key: 'bank', done: connected('bank') || has('SELECT 1 FROM BankTransaction WHERE companyId=? LIMIT 1'), href: '/bank', missing: [] },
    { key: 'reports', done: has('SELECT 1 FROM CompanyObligation WHERE companyId=? LIMIT 1'), href: '/tax-calendar', missing: [] },
  ];
}

export interface AccountingOverview {
  lockedThrough: string | null; costMethod: 'OFF' | 'AVERAGE' | 'FIFO'; depreciation: 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
  approvalSteps: number; supplierRules: number; bankRules: number; obligations: number; taxMode: string;
}
/** Current values of the accounting settings that live on their own pages. */
export function accountingOverview(db: Database.Database, companyId: number, taxMode: string): AccountingOverview {
  const value = <T>(sql: string) => (db.prepare(sql).get(companyId) as { v: T } | undefined)?.v;
  const count = (sql: string) => Number(value<number>(sql) ?? 0);
  return {
    lockedThrough: value<string | null>('SELECT lockedThrough v FROM AccountingLock WHERE companyId=?') ?? null,
    costMethod: value<AccountingOverview['costMethod']>('SELECT method v FROM InventorySettings WHERE companyId=?') ?? 'OFF',
    depreciation: value<AccountingOverview['depreciation']>('SELECT defaultMethod v FROM FixedAssetSettings WHERE companyId=?') ?? 'STRAIGHT_LINE',
    approvalSteps: count('SELECT COUNT(*) v FROM ApprovalStep WHERE companyId=?'),
    supplierRules: count('SELECT COUNT(*) v FROM SupplierDocumentRule WHERE companyId=?'),
    bankRules: count('SELECT COUNT(*) v FROM BankRule WHERE companyId=? AND active=1'),
    obligations: count('SELECT COUNT(*) v FROM CompanyObligation WHERE companyId=? AND enabled=1'),
    taxMode,
  };
}
