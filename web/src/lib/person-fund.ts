import type Database from 'better-sqlite3';
import { HttpError } from './errors';

// Purchases a person paid from own funds. The supplier is paid, so the debt moves to the person's account (D 4430 / K 2445x) with the
// purchase itself; the account accumulates what the company owes and the transfer to the person closes it (D 2445x / K bank).
// Purchase.personAccount = NULL keeps the earlier posting (the debt stays on 4430).
const words = (v: string | null | undefined) => (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
// SQL condition: the purchase `alias` has at least one payment proof (an attachment marked paymentProof).
export const hasProofSql = (alias: string) => `EXISTS(SELECT 1 FROM PurchaseDocument d WHERE d.companyId=${alias}.companyId AND d.purchaseId=${alias}.id AND d.paymentProof=1)`;
const PERSON_TITLE = /^\s*atskaitingas asmuo\s+/i;

export const personAccounts = (db: Database.Database) => db.prepare("SELECT code,name FROM ChartOfAccount WHERE code GLOB '2445*' OR code GLOB '448*' OR code GLOB '449*' ORDER BY code").all() as { code: string; name: string }[];

/** The person's account: the one used for them last, else the only 2445x account that carries their name. */
export function personAccountFor(db: Database.Database, companyId: number, person: string | null, exceptPurchase = 0): string | null {
  const want = words(person);
  if (!want.length) return null;
  const used = db.prepare("SELECT personAccount FROM Purchase WHERE companyId=? AND paidByName=? AND personAccount IS NOT NULL AND id<>? ORDER BY id DESC LIMIT 1").get(companyId, person, exceptPurchase) as { personAccount: string } | undefined;
  if (used) return used.personAccount;
  const named = personAccounts(db).filter(a => a.code.startsWith('2445') && want.every(w => words(a.name).includes(w)));
  return named.length === 1 ? named[0].code : null;
}

/** Called after the payer of a purchase is written. Purchases already linked to a payment or repaid under the earlier posting are left as they are. */
export function syncPersonAccount(db: Database.Database, companyId: number, purchaseId: number, previousName: string | null) {
  const p = db.prepare(`SELECT paidBy, paidByName, reimbursedAt, personAccount,
      EXISTS(SELECT 1 FROM PaymentAllocation WHERE purchaseId=Purchase.id) OR EXISTS(SELECT 1 FROM ManualSettlement WHERE purchaseId=Purchase.id) paid
    FROM Purchase WHERE id=? AND companyId=?`).get(purchaseId, companyId) as { paidBy: string | null; paidByName: string | null; reimbursedAt: string | null; personAccount: string | null; paid: number };
  const account = p.paidBy !== 'PERSON' || p.paid ? null
    : p.personAccount && p.paidByName === previousName ? p.personAccount // chosen by a person, keep
    : !p.personAccount && p.reimbursedAt ? null : personAccountFor(db, companyId, p.paidByName, purchaseId);
  if (account !== p.personAccount) db.prepare('UPDATE Purchase SET personAccount=? WHERE id=? AND companyId=?').run(account, purchaseId, companyId);
  if (!p.reimbursedAt) db.prepare('UPDATE Purchase SET reimbursedTransactionId=NULL WHERE id=? AND companyId=? AND reimbursedTransactionId IS NOT NULL').run(purchaseId, companyId);
}

export interface FundPurchase { id: number; series: string | null; number: string; purchaseDate: string; clientName: string | null; paidByName: string; sumWithVat: number; personAccount: string | null; bankDate: string | null; bankName: string | null; hasProof: boolean }

/** What the company owes each person, the account it accumulates on and the purchases behind it. */
export function personFunds(db: Database.Database, companyId: number) {
  // A company bank payment of the same amount around the purchase date means the company card may have paid it: then nothing is owed.
  const purchases = (db.prepare(`SELECT id, series, number, purchaseDate, clientName, paidByName, sumWithVat, personAccount, ${hasProofSql('Purchase')} AS proof FROM Purchase WHERE companyId=? AND paidBy='PERSON' AND reimbursedAt IS NULL ORDER BY purchaseDate, id`).all(companyId) as (Omit<FundPurchase, 'bankDate' | 'bankName' | 'hasProof'> & { proof: number })[]).map(({ proof, ...p }): FundPurchase => {
    const bank = db.prepare(`SELECT date, clientName FROM BankTransaction t WHERE companyId=? AND sum<0 AND ROUND(ABS(sum)*100)=ROUND(?*100) AND date(date) BETWEEN date(?,'-3 days') AND date(?,'+10 days')
      AND COALESCE(NULLIF(counterAccount,''),'4430')='4430' AND NOT EXISTS(SELECT 1 FROM PaymentAllocation WHERE bankTransactionId=t.id) ORDER BY date LIMIT 1`).get(companyId, p.sumWithVat, p.purchaseDate, p.purchaseDate) as { date: string; clientName: string | null } | undefined;
    const toPerson = bank && words(p.paidByName).every(w => words(bank.clientName).includes(w));
    return { ...p, bankDate: bank && !toPerson ? bank.date : null, bankName: bank && !toPerson ? bank.clientName : null, hasProof: proof === 1 };
  });
  const people = [...new Set(purchases.map(p => p.paidByName))].map(name => {
    const own = purchases.filter(p => p.paidByName === name), account = personAccountFor(db, companyId, name);
    const balance = account ? (db.prepare('SELECT COALESCE(SUM(CASE WHEN creditAccount=@a THEN amount ELSE 0 END),0)-COALESCE(SUM(CASE WHEN debitAccount=@a THEN amount ELSE 0 END),0) b FROM GeneralEntry WHERE companyId=@c AND (creditAccount=@a OR debitAccount=@a)').get({ a: account, c: companyId }) as { b: number }).b : null;
    return { name, owed: r2(own.reduce((a, p) => a + p.sumWithVat, 0)), account, balance: balance === null ? null : r2(balance) };
  });
  return { people, purchases, accounts: personAccounts(db) };
}

/** Posts the chosen unreimbursed purchases of a person to their account (a person's decision for purchases entered before the account was known). */
export function postToPersonAccount(db: Database.Database, companyId: number, input: { person?: unknown; account?: unknown; ids?: unknown }) {
  const { person, account, ids } = input;
  if (typeof person !== 'string' || !Array.isArray(ids) || !ids.length || !ids.every(Number.isSafeInteger)) throw new HttpError(400, 'Neteisingi duomenys');
  if (typeof account !== 'string' || !personAccounts(db).some(a => a.code === account)) throw new HttpError(400, 'Pasirinkite asmens sąskaitą iš sąskaitų plano (2445..., 448... arba 449...)');
  return db.transaction(() => {
    for (const id of ids as number[]) {
      const ok = db.prepare(`UPDATE Purchase SET personAccount=? WHERE id=? AND companyId=? AND paidBy='PERSON' AND paidByName=? AND reimbursedAt IS NULL
        AND NOT EXISTS(SELECT 1 FROM PaymentAllocation WHERE purchaseId=Purchase.id) AND NOT EXISTS(SELECT 1 FROM ManualSettlement WHERE purchaseId=Purchase.id)`).run(account, id, companyId, person).changes;
      if (!ok) throw new HttpError(409, 'Pirkimas jau apmokėtas, kompensuotas arba priklauso kitam asmeniui');
    }
    return ids.length;
  })();
}

/** Bank rules for transfers that repay a person, one per "Atskaitingas asmuo <name>" account of the chart. */
export function addFundRules(db: Database.Database, companyId: number) {
  for (const a of personAccounts(db)) {
    if (!a.code.startsWith('2445') || !PERSON_TITLE.test(a.name)) continue;
    const name = a.name.replace(PERSON_TITLE, '').trim();
    if (words(name).length < 2 || db.prepare('SELECT 1 FROM BankRule WHERE companyId=? AND account=?').get(companyId, a.code)) continue;
    db.prepare("INSERT INTO BankRule(companyId,position,direction,party,details,account) VALUES(?,0,'OUT',?,'kompensac; išlaidų grąžin',?)").run(companyId, name, a.code);
  }
}

const CONTRIBUTIONS = '308';

/** In a small partnership (MB) own money that the accountable person transfers to the company is a member's contribution: equity, not income and not a debt. */
export function addContributionRules(db: Database.Database, companyId: number) {
  const company = db.prepare('SELECT name FROM Company WHERE id=?').get(companyId) as { name: string } | undefined;
  const title = words(company?.name).join(' ');
  if (!/(^| )mb( |$)|mazoji bendrija/.test(title) || !db.prepare('SELECT 1 FROM ChartOfAccount WHERE code=?').get(CONTRIBUTIONS)) return;
  for (const a of personAccounts(db)) {
    const name = a.name.replace(PERSON_TITLE, '').trim();
    if (!a.code.startsWith('2445') || !PERSON_TITLE.test(a.name) || words(name).length < 2) continue;
    if (db.prepare("SELECT 1 FROM BankRule WHERE companyId=? AND party=? AND direction<>'OUT'").get(companyId, name)) continue;
    db.prepare("INSERT INTO BankRule(companyId,position,direction,party,details,account) VALUES(?,0,'IN',?,'',?)").run(companyId, name, CONTRIBUTIONS);
  }
}
