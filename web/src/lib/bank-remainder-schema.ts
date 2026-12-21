import type Database from 'better-sqlite3';

const VERSION = '2026-12-bank-remainder-v1';

// Journal entries of a booked remainder (sourceType BANK_REMAINDER, sourceId = bank transaction) live only as long as the link and the bank
// line they were calculated from: unlinking, deleting or changing the line removes them, and the remainder is shown as open again.
export function migrateBankRemainder(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    const drop = (company: string, txn: string) => `DELETE FROM GeneralEntry WHERE companyId=${company} AND sourceType='BANK_REMAINDER' AND sourceId=${txn};`;
    db.exec(`CREATE TRIGGER bank_remainder_unlink AFTER DELETE ON PaymentAllocation BEGIN ${drop('OLD.companyId', 'OLD.bankTransactionId')} END;
      CREATE TRIGGER bank_remainder_Bank_DELETE AFTER DELETE ON BankTransaction BEGIN ${drop('OLD.companyId', 'OLD.id')} END;
      CREATE TRIGGER bank_remainder_Bank_UPDATE AFTER UPDATE ON BankTransaction
        WHEN OLD.sum IS NOT NEW.sum OR OLD.date IS NOT NEW.date OR COALESCE(OLD.counterAccount,'') <> COALESCE(NEW.counterAccount,'') BEGIN ${drop('OLD.companyId', 'OLD.id')} END;
      CREATE TRIGGER bank_remainder_cap BEFORE INSERT ON PaymentAllocation
        WHEN EXISTS(SELECT 1 FROM GeneralEntry WHERE companyId=NEW.companyId AND sourceType='BANK_REMAINDER' AND sourceId=NEW.bankTransactionId)
        BEGIN SELECT RAISE(ABORT,'Payment exceeds bank transaction'); END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
