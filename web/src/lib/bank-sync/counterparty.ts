import type Database from 'better-sqlite3';

// Banks send no counterparty for card payments and for their own fees; the name is then only in the payment details.
// Card line:  PIRKINYS 535550******0000 2026.11.16 59.98 EUR (449286) NAMAI STORE 02182 VILNIUS  ->  NAMAI STORE
const CARD = /^(?:PIRKINYS|GRĄŽINIMAS)\s.*?\(\d{4,8}\)\s+(.+)$/iu;
// merchant, then a postcode (digits or the Irish "D02 R296") and the city or a phone number
const PLACE = /^(.+)\s+(?:[A-Z]\d{2}\s?[A-Z]\d{3}|\d{1,10})\s+\S.*$/u;
const FEE = /(?:^|\s)(?:mokestis|įkainis)(?=\s|$)/iu;

/** The name found in the details, or '' when the text does not say it clearly. Only for rows without a counterparty. */
export function counterpartyFromDetails(details: string, sum: number, bankName: string): string {
  const text = details.trim();
  const card = CARD.exec(text);
  if (card) return (PLACE.exec(card[1])?.[1] ?? card[1]).trim().slice(0, 256);
  return sum < 0 && FEE.test(text) ? bankName : '';
}

const VERSION = '2026-12-bank-sync-names';

// One-time fill of the empty names of rows already synchronized. Only clientName changes (the ledger trigger copies it to the posting);
// rows of locked periods stay as they are. Never throws, so it cannot block start-up.
export function migrateBankSyncNames(db: Database.Database) {
  try {
    db.transaction(() => {
      if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
      const rows = db.prepare(`SELECT t.id, t.sum, t.notes, COALESCE((SELECT s.aspspName FROM BankApiAccount a JOIN BankApiSession s ON s.id=a.sessionRowId WHERE a.companyId=t.companyId AND a.iban=t.accountingBankInternalName ORDER BY s.id DESC LIMIT 1),'') bank
        FROM BankTransaction t WHERE t.importBatch LIKE 'sync:%' AND COALESCE(t.clientName,'')='' AND COALESCE(t.notes,'')<>''
        AND NOT EXISTS(SELECT 1 FROM AccountingLock l WHERE l.companyId=t.companyId AND l.lockedThrough IS NOT NULL AND date(t.date)<=l.lockedThrough)`).all() as { id: number; sum: number; notes: string; bank: string }[];
      const update = db.prepare('UPDATE BankTransaction SET clientName=? WHERE id=?');
      let filled = 0;
      for (const r of rows) { const name = counterpartyFromDetails(r.notes, r.sum, r.bank); if (name) { update.run(name, r.id); filled++; } }
      db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
      if (rows.length) console.log(`Migration ${VERSION}: ${filled} of ${rows.length} bank rows got a name.`);
    })();
  } catch (err) { console.error(`Migration ${VERSION} skipped:`, err instanceof Error ? err.message : err); }
}
