import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { NOT_CLOSING_SQL } from './year-close-sql';

// Cost objects and the result per object. A journal entry belongs to the object its source is assigned to:
// SALE / PURCHASE / BANK entries through their document, a manual entry through itself ('ENTRY').
export const KINDS = ['PROJECT', 'DEPARTMENT', 'VEHICLE', 'OTHER'] as const;
export type Kind = (typeof KINDS)[number];
export type SourceType = 'SALE' | 'PURCHASE' | 'BANK' | 'ENTRY';
const SOURCES: SourceType[] = ['SALE', 'PURCHASE', 'BANK', 'ENTRY'];
export interface CostObject { id: number; code: string; name: string; kind: Kind; active: number }

const r2 = (v: number) => Math.round(v * 100) / 100;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const validDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));

export function listCostObjects(db: Database.Database, companyId: number): CostObject[] {
  return db.prepare('SELECT id, code, name, kind, active FROM CostObject WHERE companyId=? ORDER BY active DESC, code').all(companyId) as CostObject[];
}

export function saveCostObject(db: Database.Database, companyId: number, input: { id?: unknown; code?: unknown; name?: unknown; kind?: unknown; active?: unknown }) {
  const code = text(input.code, 30), name = text(input.name, 200);
  const kind = (KINDS as readonly string[]).includes(input.kind as string) ? input.kind as Kind : 'PROJECT';
  if (!code || !name) throw new HttpError(400, 'Nurodykite objekto kodą ir pavadinimą');
  const active = input.active === false ? 0 : 1;
  try {
    if (input.id !== undefined && input.id !== null) {
      const id = Number(input.id);
      if (!db.prepare('UPDATE CostObject SET code=?, name=?, kind=?, active=? WHERE id=? AND companyId=?').run(code, name, kind, active, id, companyId).changes) throw new HttpError(404, 'Objektas nerastas');
      return id;
    }
    return Number(db.prepare('INSERT INTO CostObject(companyId, code, name, kind, active) VALUES (?, ?, ?, ?, ?)').run(companyId, code, name, kind, active).lastInsertRowid);
  } catch (e) {
    if (e instanceof Error && /UNIQUE/.test(e.message)) throw new HttpError(409, 'Objektas tokiu kodu jau yra');
    throw e;
  }
}

// Deletes an object without assignments; an object in use can only be deactivated.
export function deleteCostObject(db: Database.Database, companyId: number, id: number) {
  if ((db.prepare('SELECT COUNT(*) n FROM CostAssignment WHERE costObjectId=? AND companyId=?').get(id, companyId) as { n: number }).n) throw new HttpError(409, 'Objektas naudojamas: jį galima tik išjungti');
  if (!db.prepare('DELETE FROM CostObject WHERE id=? AND companyId=?').run(id, companyId).changes) throw new HttpError(404, 'Objektas nerastas');
}

// Sets (costObjectId) or clears (null) the object of several sources at once.
export function assignCostObject(db: Database.Database, companyId: number, input: { items?: unknown; costObjectId?: unknown }) {
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 1000) throw new HttpError(400, 'Pasirinkite dokumentus');
  const objectId = input.costObjectId === null || input.costObjectId === '' || input.costObjectId === undefined ? null : Number(input.costObjectId);
  if (objectId !== null && !db.prepare('SELECT 1 FROM CostObject WHERE id=? AND companyId=?').get(objectId, companyId)) throw new HttpError(404, 'Objektas nerastas');
  const exists: Record<SourceType, Database.Statement> = {
    SALE: db.prepare('SELECT 1 FROM Sale WHERE id=? AND companyId=?'),
    PURCHASE: db.prepare('SELECT 1 FROM Purchase WHERE id=? AND companyId=?'),
    BANK: db.prepare('SELECT 1 FROM BankTransaction WHERE id=? AND companyId=?'),
    ENTRY: db.prepare("SELECT 1 FROM GeneralEntry WHERE id=? AND companyId=? AND sourceType='MANUAL'"),
  };
  let changed = 0;
  db.transaction(() => {
    for (const raw of input.items as unknown[]) {
      const item = (raw && typeof raw === 'object' ? raw : {}) as { sourceType?: unknown; sourceId?: unknown };
      const type = item.sourceType as SourceType, id = Number(item.sourceId);
      if (!SOURCES.includes(type) || !Number.isSafeInteger(id) || !exists[type].get(id, companyId)) throw new HttpError(404, 'Dokumentas nerastas');
      changed += objectId === null
        ? db.prepare('DELETE FROM CostAssignment WHERE companyId=? AND sourceType=? AND sourceId=?').run(companyId, type, id).changes
        : db.prepare('INSERT INTO CostAssignment(companyId, sourceType, sourceId, costObjectId) VALUES (?, ?, ?, ?) ON CONFLICT(companyId, sourceType, sourceId) DO UPDATE SET costObjectId=excluded.costObjectId').run(companyId, type, id, objectId).changes;
    }
  }).immediate();
  return changed;
}

// Class 5/6 entries of the period with the source each belongs to (closing entries left out).
const RESOLVED = `
  SELECT e.id, e.date, e.debitAccount, e.creditAccount, e.amount,
    CASE WHEN e.sourceType IN ('SALE','PURCHASE','BANK') THEN e.sourceType WHEN e.sourceType='MANUAL' THEN 'ENTRY' END AS st,
    CASE WHEN e.sourceType IN ('SALE','PURCHASE','BANK') THEN e.sourceId WHEN e.sourceType='MANUAL' THEN e.id END AS sid
  FROM GeneralEntry e
  WHERE e.companyId=@c AND e.date BETWEEN @from AND @to AND ${NOT_CLOSING_SQL.replace('sourceType', 'e.sourceType')}
    AND (substr(e.debitAccount,1,1) IN ('5','6') OR substr(e.creditAccount,1,1) IN ('5','6'))`;

export function costReport(db: Database.Database, companyId: number, from: unknown, to: unknown) {
  if (!validDate(from) || !validDate(to) || from > to) throw new HttpError(400, 'Neteisingas laikotarpis');
  const rows = db.prepare(`SELECT r.debitAccount, r.creditAccount, r.amount, a.costObjectId FROM (${RESOLVED}) r
      LEFT JOIN CostAssignment a ON a.companyId=@c AND a.sourceType=r.st AND a.sourceId=r.sid`).all({ c: companyId, from, to: to + 'T23:59:59' }) as { debitAccount: string; creditAccount: string; amount: number; costObjectId: number | null }[];
  const names = new Map((db.prepare('SELECT code, name FROM ChartOfAccount').all() as { code: string; name: string }[]).map(a => [a.code, a.name]));
  const groups = new Map<number | null, { income: number; expense: number; accounts: Map<string, number> }>();
  const add = (objectId: number | null, account: string, signed: number) => {
    const g = groups.get(objectId) ?? { income: 0, expense: 0, accounts: new Map() };
    if (account.startsWith('5')) g.income += -signed; else g.expense += signed; // signed: + debit, - credit
    g.accounts.set(account, (g.accounts.get(account) || 0) + signed);
    groups.set(objectId, g);
  };
  for (const r of rows) {
    if (/^[56]/.test(r.debitAccount)) add(r.costObjectId, r.debitAccount, r.amount);
    if (/^[56]/.test(r.creditAccount)) add(r.costObjectId, r.creditAccount, -r.amount);
  }
  const objects = new Map(listCostObjects(db, companyId).map(o => [o.id, o]));
  const result = [...groups.entries()].map(([id, g]) => ({
    costObject: id === null ? null : objects.get(id) ?? null,
    income: r2(g.income), expense: r2(g.expense), result: r2(g.income - g.expense),
    accounts: [...g.accounts.entries()].filter(([, v]) => Math.abs(v) >= 0.005).sort(([a], [b]) => a.localeCompare(b)).map(([code, v]) => ({ code, name: names.get(code) || '', amount: r2(code.startsWith('5') ? -v : v) })),
  })).sort((a, b) => (a.costObject ? a.costObject.code : '\uffff').localeCompare(b.costObject ? b.costObject.code : '\uffff'));
  return { from, to, objects: result };
}

// Documents of the period with income or expense entries, for assigning them: one row per source.
export function assignableSources(db: Database.Database, companyId: number, from: unknown, to: unknown, onlyUnassigned = false) {
  if (!validDate(from) || !validDate(to) || from > to) throw new HttpError(400, 'Neteisingas laikotarpis');
  const rows = db.prepare(`SELECT r.st sourceType, r.sid sourceId, MIN(r.date) date, ROUND(SUM(CASE WHEN substr(r.debitAccount,1,1) IN ('5','6') THEN r.amount ELSE 0 END) + SUM(CASE WHEN substr(r.creditAccount,1,1) IN ('5','6') THEN r.amount ELSE 0 END), 2) amount,
      GROUP_CONCAT(DISTINCT CASE WHEN substr(r.debitAccount,1,1) IN ('5','6') THEN r.debitAccount ELSE r.creditAccount END) accounts, a.costObjectId
    FROM (${RESOLVED}) r LEFT JOIN CostAssignment a ON a.companyId=@c AND a.sourceType=r.st AND a.sourceId=r.sid
    WHERE r.st IS NOT NULL ${onlyUnassigned ? 'AND a.costObjectId IS NULL' : ''}
    GROUP BY r.st, r.sid ORDER BY MIN(r.date) DESC, r.st, r.sid LIMIT 2000`).all({ c: companyId, from, to: to + 'T23:59:59' }) as { sourceType: SourceType; sourceId: number; date: string; amount: number; accounts: string; costObjectId: number | null }[];
  const label = {
    SALE: db.prepare("SELECT TRIM(COALESCE(series,'')||' '||COALESCE(number,'')) label, clientName party FROM Sale WHERE id=?"),
    PURCHASE: db.prepare("SELECT TRIM(COALESCE(series,'')||' '||COALESCE(number,'')) label, clientName party FROM Purchase WHERE id=?"),
    BANK: db.prepare("SELECT COALESCE(number,'') label, clientName party FROM BankTransaction WHERE id=?"),
    ENTRY: db.prepare("SELECT COALESCE(docNumber,'') label, COALESCE(description, clientName) party FROM GeneralEntry WHERE id=?"),
  } as const;
  return rows.map(r => {
    const info = label[r.sourceType].get(r.sourceId) as { label: string; party: string | null } | undefined;
    return { ...r, label: info?.label || '', party: info?.party || '' };
  });
}
