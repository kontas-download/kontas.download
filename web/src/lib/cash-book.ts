import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { dateValue } from './validation';

// The cash book is the general ledger seen from account 272: every posting that touches it is a cash movement.
export interface CashOrder { id: number; type: 'IN' | 'OUT'; number: number; date: string; amount: number; party: string; basis: string; account: string; source: string }
export interface CashRow { source: string; type: 'IN' | 'OUT'; date: string; docNumber: string; party: string; description: string; account: string; amount: number; balance: number; order: { id: number; label: string } | null }
export interface CashBook { from: string; to: string; opening: number; rows: CashRow[]; income: number; expense: number; closing: number; negativeOn: string | null; cancelled: { id: number; label: string; date: string; amount: number; party: string }[] }

const cents = (v: number) => Math.round(v * 100);
export const orderLabel = (o: { type: string; number: number }) => `${o.type === 'IN' ? 'KPO' : 'KIO'}-${String(o.number).padStart(4, '0')}`;

type Movement = Omit<CashRow, 'balance' | 'order'>;
function movements(db: Database.Database, companyId: number, to: string): Movement[] {
  const rows = db.prepare(`SELECT id,substr(date,1,10) date,COALESCE(docNumber,'') docNumber,debitAccount d,creditAccount c,amount,COALESCE(clientName,'') party,COALESCE(description,'') description,sourceType,sourceId
    FROM GeneralEntry WHERE companyId=? AND (debitAccount GLOB '272*')<>(creditAccount GLOB '272*') AND substr(date,1,10)<=? ORDER BY substr(date,1,10),id`)
    .all(companyId, to) as { id: number; date: string; docNumber: string; d: string; c: string; amount: number; party: string; description: string; sourceType: string | null; sourceId: number | null }[];
  return rows.filter(r => cents(r.amount) !== 0).map(r => {
    const debit = r.d.startsWith('272');
    // a negative posting moves the money the other way
    return {
      source: r.sourceId && (r.sourceType === 'BANK' || r.sourceType === 'SETTLEMENT') ? `${r.sourceType}:${r.sourceId}` : `ENTRY:${r.id}`,
      type: debit === (r.amount > 0) ? 'IN' : 'OUT', date: r.date, docNumber: r.docNumber, party: r.party, description: r.description, account: debit ? r.c : r.d, amount: Math.abs(r.amount),
    };
  });
}

const orders = (db: Database.Database, companyId: number) => db.prepare('SELECT id,type,number,date,amount,party,basis,account,source FROM CashOrder WHERE companyId=? ORDER BY id').all(companyId) as CashOrder[];
const fits = (o: CashOrder, m: Movement) => o.source === m.source && o.type === m.type && o.date === m.date && cents(o.amount) === cents(m.amount);

export function checkedPeriod(from: unknown, to: unknown): { from: string; to: string } {
  dateValue(from); dateValue(to);
  if ((from as string) > (to as string)) throw new HttpError(400, 'Neteisingas laikotarpis');
  return { from: from as string, to: to as string };
}

export function cashBook(db: Database.Database, companyId: number, from: string, to: string): CashBook {
  const bySource = new Map<string, CashOrder[]>();
  const all = orders(db, companyId);
  for (const o of all) (bySource.get(o.source) ?? bySource.set(o.source, []).get(o.source)!).push(o);
  let balance = 0, opening = 0, income = 0, expense = 0, negativeOn: string | null = null;
  const rows: CashRow[] = [], live = new Set<number>();
  for (const m of movements(db, companyId, to)) {
    const order = bySource.get(m.source)?.filter(o => fits(o, m)).pop();
    if (order) live.add(order.id);
    balance += m.type === 'IN' ? cents(m.amount) : -cents(m.amount);
    if (m.date < from) { opening = balance; continue; }
    if (m.type === 'IN') income += cents(m.amount); else expense += cents(m.amount);
    if (balance < 0) negativeOn ??= m.date;
    rows.push({ ...m, balance: balance / 100, order: order ? { id: order.id, label: orderLabel(order) } : null });
  }
  const cancelled = all.filter(o => o.date >= from && o.date <= to && !live.has(o.id)).map(o => ({ id: o.id, label: orderLabel(o), date: o.date, amount: o.amount, party: o.party }));
  return { from, to, opening: opening / 100, rows, income: income / 100, expense: expense / 100, closing: balance / 100, negativeOn, cancelled };
}

/** Issues the order of one cash movement, or returns the one already issued. */
export function issueCashOrder(db: Database.Database, companyId: number, source: unknown): { id: number; label: string } {
  if (typeof source !== 'string' || !/^(SETTLEMENT|BANK|ENTRY):[0-9]+$/.test(source)) throw new HttpError(400, 'Neteisingi duomenys');
  return db.transaction(() => {
    const m = movements(db, companyId, '9999-12-31').find(x => x.source === source);
    if (!m) throw new HttpError(404, 'Kasos operacija nerasta');
    const issued = orders(db, companyId).filter(o => fits(o, m)).pop();
    if (issued) return { id: issued.id, label: orderLabel(issued) };
    const { number } = db.prepare('SELECT COALESCE(MAX(number),0)+1 number FROM CashOrder WHERE companyId=? AND type=?').get(companyId, m.type) as { number: number };
    const basis = source.startsWith('SETTLEMENT:') && m.docNumber
      ? `${m.type === 'IN' ? 'Apmokėjimas pagal sąskaitą' : 'Apmokėjimas pagal tiekėjo dokumentą'} ${m.docNumber}`
      : [m.description, m.docNumber].filter(Boolean).join(', ');
    const id = Number(db.prepare('INSERT INTO CashOrder(companyId,type,number,date,amount,party,basis,account,source,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(companyId, m.type, number, m.date, m.amount, m.party, basis.slice(0, 300), m.account, source, Date.now()).lastInsertRowid);
    return { id, label: orderLabel({ type: m.type, number }) };
  }).immediate();
}

export function cashOrder(db: Database.Database, companyId: number, id: number): CashOrder & { cancelled: boolean } {
  const order = orders(db, companyId).find(o => o.id === id);
  if (!order) throw new HttpError(404, 'Įrašas nerastas');
  return { ...order, cancelled: !movements(db, companyId, order.date).some(m => fits(order, m)) };
}

// ---------- amount in words (Lithuanian) ----------
const ONES = ['', 'vienas', 'du', 'trys', 'keturi', 'penki', 'šeši', 'septyni', 'aštuoni', 'devyni', 'dešimt', 'vienuolika', 'dvylika', 'trylika', 'keturiolika', 'penkiolika', 'šešiolika', 'septyniolika', 'aštuoniolika', 'devyniolika'];
const TENS = ['', '', 'dvidešimt', 'trisdešimt', 'keturiasdešimt', 'penkiasdešimt', 'šešiasdešimt', 'septyniasdešimt', 'aštuoniasdešimt', 'devyniasdešimt'];
const form = (n: number, [one, few, many]: string[]) => n % 10 === 0 || (n % 100 > 10 && n % 100 < 20) ? many : n % 10 === 1 ? one : few;
const below1000 = (n: number) => {
  const h = Math.floor(n / 100), rest = n % 100;
  return [h ? `${ONES[h]} ${h === 1 ? 'šimtas' : 'šimtai'}` : '', rest < 20 ? ONES[rest] : `${TENS[Math.floor(rest / 10)]} ${ONES[rest % 10]}`.trim()].filter(Boolean).join(' ');
};
export function amountInWords(amount: number): string {
  const total = cents(amount), euros = Math.floor(total / 100);
  const m = Math.floor(euros / 1e6), k = Math.floor(euros / 1000) % 1000;
  const text = [m ? `${below1000(m)} ${form(m, ['milijonas', 'milijonai', 'milijonų'])}` : '', k ? `${below1000(k)} ${form(k, ['tūkstantis', 'tūkstančiai', 'tūkstančių'])}` : '', below1000(euros % 1000)].filter(Boolean).join(' ') || 'nulis';
  return `${text[0].toUpperCase()}${text.slice(1)} ${form(euros, ['euras', 'eurai', 'eurų'])} ${String(total % 100).padStart(2, '0')} ct`;
}
