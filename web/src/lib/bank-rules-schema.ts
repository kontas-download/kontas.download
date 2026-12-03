import type Database from 'better-sqlite3';
import { rebuildAuditTriggers } from './control-schema';
import { ledgerAccountFor } from './bank-rules';

const VERSION = '2026-12-bank-rules-v1';

// Second account of a bank posting (NULL = as before: 2410 for incoming, 4430 for outgoing money), the chart account of a connected bank
// account and the rules that fill them. Existing transactions and their postings are not touched.
export function migrateBankRules(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`ALTER TABLE BankTransaction ADD COLUMN counterAccount TEXT;
      ALTER TABLE BankApiAccount ADD COLUMN ledgerAccount TEXT NOT NULL DEFAULT '2710';
      CREATE TABLE BankRule(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('IN','OUT','ANY')),
        party TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        account TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)));
      CREATE INDEX idx_BankRule_company ON BankRule(companyId,position);
      CREATE TABLE BankRuleSeed(companyId INTEGER PRIMARY KEY REFERENCES Company(id) ON DELETE CASCADE);`);
    for (const name of ['ledger_Bank_INSERT', 'ledger_Bank_UPDATE']) {
      const trigger = db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name) as { sql: string } | undefined;
      if (!trigger || !trigger.sql.includes("ELSE '4430' END") || !trigger.sql.includes("THEN '2410' ELSE")) throw new Error('Unexpected accounting trigger: ' + name);
      db.exec('DROP TRIGGER ' + name);
      db.exec(trigger.sql.replace("ELSE '4430' END", "ELSE COALESCE(NULLIF(NEW.counterAccount,''),'4430') END").replace("THEN '2410' ELSE", "THEN COALESCE(NULLIF(NEW.counterAccount,''),'2410') ELSE"));
    }
    // A payment for wages, taxes or fees cannot also pay an invoice.
    db.exec(`CREATE TRIGGER payment_allocation_counter_account BEFORE INSERT ON PaymentAllocation
      WHEN EXISTS(SELECT 1 FROM BankTransaction t WHERE t.id=NEW.bankTransactionId AND COALESCE(t.counterAccount,'')<>'' AND t.counterAccount<>CASE WHEN t.sum>0 THEN '2410' ELSE '4430' END)
      BEGIN SELECT RAISE(ABORT,'Bank transaction already classified'); END;`);
    rebuildAuditTriggers(db, ['BankTransaction']);
    for (const a of db.prepare('SELECT id,iban FROM BankApiAccount').all() as { id: number; iban: string }[]) db.prepare('UPDATE BankApiAccount SET ledgerAccount=? WHERE id=?').run(ledgerAccountFor(db, a.iban), a.id);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
