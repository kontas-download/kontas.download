import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { ecbRate, type RateDeps } from './exchange-rates';
import { LOSS_ACCOUNT, GAIN_ACCOUNT } from './bank-remainder-split';

// Revaluation of open foreign-currency supplier debts at a balance date (usually 31 December).
// Every purchase keeps EUR amounts converted at the document rate; PurchaseForeignAmount keeps what the document printed.
// The part still unpaid on the date is converted again at the ECB rate of that date; the difference is posted
//   - debt grew (EUR weaker):   D 6803 / K 4430 (negative exchange effect),
//   - debt shrank (EUR stronger): D 4430 / K 5803 (positive exchange effect),
// and reversed the next day, so the rate difference booked when the debt is paid still compares with the document rate
// and nothing is counted twice. All entries carry sourceType 'FX_REVAL' and sourceId = the purchase.
export const FX_SOURCE = 'FX_REVAL';
const r2 = (v: number) => Math.round(v * 100) / 100;
const cents = (v: number) => Math.round(v * 100);

function checkDate(value: unknown): string {
  const d = typeof value === 'string' ? value : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z')) || new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) !== d) throw new HttpError(400, 'Neteisinga data');
  return d;
}
const nextDay = (d: string) => new Date(Date.parse(d + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
const docNumber = (date: string) => `PERKAINOJIMAS-${date}`;

export interface RevaluationLine {
  purchaseId: number; label: string; supplier: string; clientId: number | null; date: string; currency: string;
  documentRate: number; foreignOpen: number; eurOpen: number; rate: number | null; rateDate: string | null; eurRevalued: number | null; difference: number | null;
}

// Open foreign-currency debts of supplier invoices on the date (supplier credit notes and payments up to the date reduce them).
function openForeignDebts(db: Database.Database, companyId: number, date: string) {
  return db.prepare(`SELECT p.id purchaseId, TRIM(COALESCE(p.series,'')||' '||COALESCE(p.number,'')) label, COALESCE(p.clientName,'') supplier, p.clientId, p.purchaseDate date,
      f.currency, f.rate documentRate, f.gross foreignGross, p.sumWithVat gross,
      ROUND(p.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Purchase c WHERE c.originalPurchaseId=p.id AND c.purchaseDate<=@d),0), 2) due,
      ROUND(COALESCE((SELECT SUM(a.amount) FROM PaymentAllocation a JOIN BankTransaction t ON t.id=a.bankTransactionId WHERE a.purchaseId=p.id AND date(t.date)<=@d),0)
        + COALESCE((SELECT SUM(m.amount) FROM ManualSettlement m WHERE m.purchaseId=p.id AND date(m.date)<=@d),0), 2) paid
    FROM Purchase p JOIN PurchaseForeignAmount f ON f.purchaseId=p.id
    WHERE p.companyId=@c AND COALESCE(p.docType,'SF')='SF' AND p.personAccount IS NULL AND p.purchaseDate<=@d AND f.currency<>'EUR' AND p.sumWithVat>0
    ORDER BY p.purchaseDate, p.id`).all({ c: companyId, d: date }) as { purchaseId: number; label: string; supplier: string; clientId: number | null; date: string; currency: string; documentRate: number; foreignGross: number; gross: number; due: number; paid: number }[];
}

export function postedRevaluation(db: Database.Database, companyId: number, date: string) {
  return db.prepare(`SELECT id, date, debitAccount, creditAccount, amount, sourceId FROM GeneralEntry WHERE companyId=? AND sourceType='${FX_SOURCE}' AND docNumber=? ORDER BY id`).all(companyId, docNumber(date)) as { id: number; date: string; debitAccount: string; creditAccount: string; amount: number; sourceId: number }[];
}

// The proposal: every open foreign debt with the rate of the date. A missing rate leaves the line without a difference (not posted).
export async function revaluationPreview(db: Database.Database, companyId: number, dateInput: unknown, deps: RateDeps = {}) {
  const date = checkDate(dateInput);
  const rates = new Map<string, { rate: number; rateDate: string } | null>();
  const lines: RevaluationLine[] = [];
  for (const d of openForeignDebts(db, companyId, date)) {
    const eurOpen = r2(d.due - d.paid);
    if (cents(eurOpen) <= 0) continue;
    // The unpaid share of the document, in its currency.
    const foreignOpen = r2(d.foreignGross * (eurOpen / d.gross));
    if (!rates.has(d.currency)) {
      try { const r = await ecbRate(db, d.currency, date, deps); rates.set(d.currency, { rate: r.rate, rateDate: r.rateDate }); }
      catch { rates.set(d.currency, null); }
    }
    const rate = rates.get(d.currency) ?? null;
    const eurRevalued = rate ? r2(foreignOpen / rate.rate) : null;
    lines.push({ purchaseId: d.purchaseId, label: d.label, supplier: d.supplier, clientId: d.clientId, date: d.date, currency: d.currency, documentRate: d.documentRate, foreignOpen, eurOpen,
      rate: rate?.rate ?? null, rateDate: rate?.rateDate ?? null, eurRevalued, difference: eurRevalued === null ? null : r2(eurRevalued - eurOpen) });
  }
  const posted = postedRevaluation(db, companyId, date);
  const lockedThrough = (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;
  const sum = (filter: (n: number) => boolean) => r2(lines.reduce((a, l) => a + (l.difference !== null && filter(l.difference) ? l.difference : 0), 0));
  return {
    date, reversalDate: nextDay(date), lines,
    loss: sum(n => n > 0), gain: r2(0 - sum(n => n < 0)),
    missingRates: [...rates.entries()].filter(([, r]) => !r).map(([c]) => c),
    posted: posted.length > 0, postedEntries: posted.length,
    locked: Boolean(lockedThrough && lockedThrough >= date),
  };
}

// Writes the revaluation computed by revaluationPreview (synchronous, so it runs inside the audit actor context).
export function applyRevaluation(db: Database.Database, companyId: number, preview: Awaited<ReturnType<typeof revaluationPreview>>) {
  if (preview.locked) throw new HttpError(409, 'Laikotarpis užrakintas: perkainoti negalima');
  if (preview.posted) throw new HttpError(409, 'Šios datos perkainojimas jau įregistruotas: pirmiausia jį atšaukite');
  const lines = preview.lines.filter(l => l.difference !== null && cents(l.difference) !== 0);
  if (!lines.length) throw new HttpError(409, 'Nėra ką perkainoti: atvirų skolų valiuta nėra arba kursas nepasikeitė');
  db.transaction(() => {
    if (postedRevaluation(db, companyId, preview.date).length) throw new HttpError(409, 'Šios datos perkainojimas jau įregistruotas: pirmiausia jį atšaukite');
    const ensure = db.prepare('INSERT INTO ChartOfAccount(code, name) SELECT ?, ? WHERE NOT EXISTS(SELECT 1 FROM ChartOfAccount WHERE code=?)');
    ensure.run(LOSS_ACCOUNT, 'Neigiama valiutų kursų pasikeitimo įtaka', LOSS_ACCOUNT);
    ensure.run(GAIN_ACCOUNT, 'Teigiama valiutų kursų pasikeitimo įtaka', GAIN_ACCOUNT);
    const insert = db.prepare(`INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,clientId,clientName,description,sourceType,sourceId) VALUES(?,?,?,?,?,?,?,?,?,'${FX_SOURCE}',?)`);
    for (const l of lines) {
      const diff = l.difference as number;
      const [debit, credit] = diff > 0 ? [LOSS_ACCOUNT, '4430'] : ['4430', GAIN_ACCOUNT];
      const text = `${l.label}: ${l.foreignOpen.toFixed(2)} ${l.currency}, kursas ${l.documentRate} → ${l.rate} (${l.rateDate})`;
      insert.run(companyId, preview.date, docNumber(preview.date), debit, credit, Math.abs(diff), l.clientId, l.supplier, `Valiutos perkainojimas ${text}`.slice(0, 500), l.purchaseId);
      insert.run(companyId, preview.reversalDate, docNumber(preview.date), credit, debit, Math.abs(diff), l.clientId, l.supplier, `Perkainojimo atstatymas ${text}`.slice(0, 500), l.purchaseId);
    }
  }).immediate();
}

export function cancelRevaluation(db: Database.Database, companyId: number, dateInput: unknown) {
  const date = checkDate(dateInput);
  const lockedThrough = (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;
  if (lockedThrough && lockedThrough >= date) throw new HttpError(409, 'Laikotarpis užrakintas: perkainojimo atšaukti negalima');
  const removed = db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='${FX_SOURCE}' AND docNumber=?`).run(companyId, docNumber(date)).changes;
  if (!removed) throw new HttpError(404, 'Šios datos perkainojimas neįregistruotas');
  return removed;
}
