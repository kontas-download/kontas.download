import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { addContributionRules, addFundRules } from './person-fund';

// Rules that choose the second side of a bank posting (what the money was for) of synchronized rows. The first active rule that fits wins;
// without one the posting stays as before: incoming against 2410, outgoing against 4430, to be closed by a linked document.
export type Direction = 'IN' | 'OUT' | 'ANY';
export interface BankRule { id: number; position: number; direction: Direction; party: string; details: string; account: string; active: number }
export interface RuleInput { direction: Direction; party: string; details: string; account: string; active: boolean }
export interface BankRow { sum: number; clientName: string | null; notes: string | null; counterIban?: string }

export const DEFAULT_BANK_ACCOUNT = '2710';
const IN_TRANSIT = '273';
const fold = (v: string | null | undefined) => (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9а-я]+/g, ' ').trim();

const SODRA = 'valstybinio socialinio draudimo; sodra';
const VMI = 'valstybinė mokesčių inspekcija; vmi';
const BANKS = 'swedbank; seb; luminor; citadele; artea; šiaulių bankas';
// Account candidates in order of preference: the first one present in the chart is used, a rule without any is not created.
const DEFAULTS: { direction: Direction; party: string; details: string; accounts: string[] }[] = [
  { direction: 'OUT', party: SODRA, details: '322; 340', accounts: ['44943', '4486', '4482'] }, // health insurance of a self-employed person or MB member
  { direction: 'OUT', party: SODRA, details: '310', accounts: ['44942', '4482'] }, // social insurance of a self-employed person or MB member
  { direction: 'OUT', party: SODRA, details: '', accounts: ['4482'] },
  { direction: 'OUT', party: VMI, details: '1311; 1312', accounts: ['4481'] }, // income tax withheld from wages
  { direction: 'OUT', party: VMI, details: '', accounts: ['4493'] },
  { direction: 'IN', party: SODRA, details: '', accounts: ['2444'] },
  { direction: 'IN', party: VMI, details: '', accounts: ['2443'] },
  { direction: 'OUT', party: '', details: 'pagal paslaugų sutartį', accounts: ['44941', '4494'] },
  { direction: 'OUT', party: '', details: 'atlyginim; darbo užmokest', accounts: ['4480'] },
  { direction: 'OUT', party: BANKS, details: 'mokestis; įkainis', accounts: ['6118'] },
  { direction: 'ANY', party: '', details: 'grynųjų; grynieji', accounts: ['272'] },
  { direction: 'IN', party: '', details: 'grąžinimas', accounts: ['4430'] }, // a card purchase returned by the shop
];

const accountExists = (db: Database.Database, code: string) => Boolean(db.prepare('SELECT 1 FROM ChartOfAccount WHERE code=?').get(code));

/** Creates the standard rules once per company; rules deleted later do not come back. */
export function seedBankRules(db: Database.Database, companyId: number) {
  // Add-ons put a few accounts into an otherwise empty chart; wait for the real one, otherwise most rules would be lost for good.
  if (!accountExists(db, '2410') || !accountExists(db, '4430')) return;
  db.transaction(() => {
    if (!db.prepare('INSERT OR IGNORE INTO BankRuleSeed(companyId) VALUES(?)').run(companyId).changes) return;
    const insert = db.prepare('INSERT INTO BankRule(companyId,position,direction,party,details,account) VALUES(?,?,?,?,?,?)');
    DEFAULTS.forEach((r, i) => { const account = r.accounts.find(a => accountExists(db, a)); if (account) insert.run(companyId, i + 1, r.direction, r.party, r.details, account); });
    addFundRules(db, companyId);
    addContributionRules(db, companyId);
  })();
}

export function listBankRules(db: Database.Database, companyId: number): BankRule[] {
  seedBankRules(db, companyId);
  return db.prepare('SELECT id,position,direction,party,details,account,active FROM BankRule WHERE companyId=? ORDER BY position,id').all(companyId) as BankRule[];
}

/** Replaces the whole ordered list. */
export function saveBankRules(db: Database.Database, companyId: number, input: unknown): BankRule[] {
  if (!Array.isArray(input) || input.length > 200) throw new HttpError(400, 'Neteisingos taisyklės');
  const rules = input.map((r: any): RuleInput => {
    const text = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 300) : '';
    const rule = { direction: r?.direction, party: text(r?.party), details: text(r?.details), account: text(r?.account), active: r?.active !== false && r?.active !== 0 };
    if (!['IN', 'OUT', 'ANY'].includes(rule.direction)) throw new HttpError(400, 'Neteisingos taisyklės');
    if (!alternatives(rule.party).length && !alternatives(rule.details).length) throw new HttpError(400, 'Taisyklei reikia gavėjo arba paskirties teksto');
    if (!accountExists(db, rule.account)) throw new HttpError(400, 'Sąskaitų plane nėra nurodytos sąskaitos');
    return rule;
  });
  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO BankRuleSeed(companyId) VALUES(?)').run(companyId);
    db.prepare('DELETE FROM BankRule WHERE companyId=?').run(companyId);
    const insert = db.prepare('INSERT INTO BankRule(companyId,position,direction,party,details,account,active) VALUES(?,?,?,?,?,?,?)');
    rules.forEach((r, i) => insert.run(companyId, i + 1, r.direction, r.party, r.details, r.account, r.active ? 1 : 0));
  })();
  return listBankRules(db, companyId);
}

const alternatives = (pattern: string) => pattern.split(';').map(fold).filter(Boolean);
// Text matches from the beginning of a word ("atlyginim" fits "Atlyginimas"); codes and short names only as a whole word
// ("322" does not fit "3225", "seb" does not fit "Sebastijonas").
function fits(pattern: string, text: string) {
  const list = alternatives(pattern), hay = ` ${fold(text)} `;
  return !pattern.trim() || list.some(p => hay.includes(/\d$/.test(p) || p.length <= 5 ? ` ${p} ` : ` ${p}`));
}

/** Returns a function that gives the second account of a row, or null when no rule fits. */
export function bankClassifier(db: Database.Database, companyId: number) {
  const codes = new Set((db.prepare('SELECT code FROM ChartOfAccount').all() as { code: string }[]).map(r => r.code));
  const rules = listBankRules(db, companyId).filter(r => r.active && codes.has(r.account));
  const own = new Set((db.prepare("SELECT iban FROM BankApiAccount WHERE companyId=? AND iban<>''").all(companyId) as { iban: string }[]).map(r => r.iban));
  const words = (v: string | null | undefined) => fold(v).split(' ').sort().join(' ');
  const self = words((db.prepare('SELECT name FROM Company WHERE id=?').get(companyId) as { name: string } | undefined)?.name);
  return (row: BankRow): string | null => {
    // Between the company's own accounts both lines go through "money in transit", so the transfer is not counted twice.
    if (codes.has(IN_TRANSIT) && ((row.counterIban && own.has(row.counterIban)) || (self && words(row.clientName) === self))) return IN_TRANSIT;
    return rules.find(r => (r.direction === 'ANY' || (r.direction === 'IN') === row.sum > 0) && fits(r.party, row.clientName || '') && fits(r.details, row.notes || ''))?.account ?? null;
  };
}

/** The chart account of one bank account: the only 271x account whose name carries the last four digits of the IBAN, else the general one. */
export function ledgerAccountFor(db: Database.Database, iban: string): string {
  const last = iban.slice(-4);
  if (!/^\d{4}$/.test(last)) return DEFAULT_BANK_ACCOUNT;
  const hits = (db.prepare("SELECT code,name FROM ChartOfAccount WHERE code GLOB '271*'").all() as { code: string; name: string }[]).filter(a => new RegExp(`(?<!\\d)${last}(?!\\d)`).test(a.name));
  return hits.length === 1 ? hits[0].code : DEFAULT_BANK_ACCOUNT;
}

export interface RuleChange { id: number; date: string; sum: number; clientName: string; notes: string; bankFrom: string; bankTo: string; counterFrom: string; counterTo: string }

/** What the rules would change in rows already synchronized. Rows of locked periods, linked rows and accounts set by hand are left alone. */
export function ruleChanges(db: Database.Database, companyId: number): RuleChange[] {
  const classify = bankClassifier(db, companyId);
  const rows = db.prepare(`SELECT t.id,t.date,t.sum,COALESCE(t.clientName,'') clientName,COALESCE(t.notes,'') notes,COALESCE(NULLIF(t.correspondenceAccountCode,''),'2710') bank,t.counterAccount,
      (SELECT a.ledgerAccount FROM BankApiAccount a WHERE a.companyId=t.companyId AND a.iban=t.accountingBankInternalName ORDER BY a.enabled DESC,a.id DESC LIMIT 1) ledger,
      EXISTS(SELECT 1 FROM PaymentAllocation p WHERE p.bankTransactionId=t.id) linked
    FROM BankTransaction t WHERE t.companyId=? AND t.importBatch LIKE 'sync:%'
      AND NOT EXISTS(SELECT 1 FROM AccountingLock l WHERE l.companyId=t.companyId AND l.lockedThrough IS NOT NULL AND date(t.date)<=l.lockedThrough)
    ORDER BY t.date DESC,t.id DESC`).all(companyId) as { id: number; date: string; sum: number; clientName: string; notes: string; bank: string; counterAccount: string | null; ledger: string | null; linked: number }[];
  return rows.map(r => {
    const usual = r.sum > 0 ? '2410' : '4430';
    const counterFrom = r.counterAccount || usual;
    return { id: r.id, date: r.date, sum: r.sum, clientName: r.clientName, notes: r.notes, bankFrom: r.bank, bankTo: r.bank === DEFAULT_BANK_ACCOUNT && r.ledger ? r.ledger : r.bank,
      counterFrom, counterTo: r.counterAccount || r.linked ? counterFrom : classify(r) ?? usual };
  }).filter(c => c.bankFrom !== c.bankTo || c.counterFrom !== c.counterTo);
}

export function applyRuleChanges(db: Database.Database, companyId: number): number {
  return db.transaction(() => {
    const changes = ruleChanges(db, companyId);
    const bank = db.prepare('UPDATE BankTransaction SET correspondenceAccountCode=? WHERE id=? AND companyId=?');
    const counter = db.prepare('UPDATE BankTransaction SET counterAccount=? WHERE id=? AND companyId=?');
    for (const c of changes) {
      if (c.bankFrom !== c.bankTo) bank.run(c.bankTo, c.id, companyId);
      if (c.counterFrom !== c.counterTo) counter.run(c.counterTo, c.id, companyId);
    }
    return changes.length;
  })();
}

/** Second account typed by a person: empty = the usual one. A linked payment must stay on the account of its document. */
export function checkedCounterAccount(db: Database.Database, value: unknown, sum: number, transactionId?: number): string | null {
  const code = typeof value === 'string' ? value.trim() : '';
  if (!code) return null;
  if (!accountExists(db, code)) throw new HttpError(400, 'Sąskaitų plane nėra nurodytos sąskaitos');
  if (transactionId && code !== (sum > 0 ? '2410' : '4430') && db.prepare('SELECT 1 FROM PaymentAllocation WHERE bankTransactionId=?').get(transactionId)) throw new HttpError(409, 'Operacija susieta su dokumentu: pirmiausia ją atsiekite');
  return code;
}
