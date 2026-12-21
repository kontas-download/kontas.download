import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { bankRows, type LinkedDocument } from './bank-list';
import { counterOf } from './bank-proof';
import { cents, LOSS_ACCOUNT, GAIN_ACCOUNT } from './bank-remainder-split';

// Books what is left of a card line after its foreign-currency purchase was linked: the bank's exchange fee and the rate difference.
// The line itself is posted to 4430 for the whole amount, so the remainder is moved from 4430 to the accounts the person confirmed.
export function bookRemainder(db: Database.Database, companyId: number, transactionId: number, input: { fee?: unknown; feeAccount?: unknown; differenceAccount?: unknown }) {
  if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new HttpError(400, 'Neteisingas ID');
  const fee = input.fee;
  if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || Math.abs(Math.round(fee * 100) - fee * 100) > 1e-6) throw new HttpError(400, 'Neteisinga suma');
  db.transaction(() => {
    const row = bankRows(db, companyId).find(t => t.id === transactionId);
    if (!row) throw new HttpError(404, 'Įrašas nerastas');
    if (row.foreignRemainder === null || !(row.sum < 0) || counterOf(row) !== '4430') throw new HttpError(409, 'Banko operacija neturi nepriskirto valiutos likučio');
    const difference = cents(row.foreignRemainder) - cents(fee);
    const parts: { amount: number; account: unknown; text: string }[] = [
      { amount: cents(fee), account: input.feeAccount, text: 'Banko mokestis už valiutos keitimą' },
      { amount: difference, account: input.differenceAccount ?? (difference > 0 ? LOSS_ACCOUNT : GAIN_ACCOUNT), text: 'Valiutos kurso skirtumas' },
    ];
    const insert = db.prepare("INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,clientName,description,sourceType,sourceId) VALUES(?,?,?,?,?,?,?,?,'BANK_REMAINDER',?)");
    for (const p of parts) {
      if (!p.amount) continue;
      const account = typeof p.account === 'string' ? p.account.trim() : '';
      // Only income and expense accounts: a balance-sheet account would just move the open amount elsewhere.
      if (!/^[56]\d{2,5}$/.test(account) || !db.prepare('SELECT 1 FROM ChartOfAccount WHERE code=?').get(account)) throw new HttpError(400, 'Nurodykite esamą pajamų arba sąnaudų sąskaitą (5 arba 6 klasė)');
      const [debit, credit] = p.amount > 0 ? [account, '4430'] : ['4430', account];
      insert.run(companyId, row.date, row.number, debit, credit, Math.abs(p.amount) / 100, row.clientName, `${p.text}: ${row.documents.map((d: LinkedDocument) => d.label).join(', ')}`.slice(0, 500), transactionId);
    }
  }).immediate();
}

export function clearRemainder(db: Database.Database, companyId: number, transactionId: number) {
  if (!db.prepare("DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='BANK_REMAINDER' AND sourceId=?").run(companyId, transactionId).changes) throw new HttpError(404, 'Įrašas nerastas');
}

