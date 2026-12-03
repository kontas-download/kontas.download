import type Database from 'better-sqlite3';
import { rebuildAuditTriggers } from './control-schema';
import { addContributionRules, addFundRules } from './person-fund';

const VERSION = '2026-12-person-fund-v1';
const CONTRIBUTIONS = '2026-12-member-contribution-rule';

// The account on which the debt to a person who paid from own funds accumulates, and the bank transfer that repaid it.
// Existing purchases keep NULL and their postings.
export function migratePersonFund(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec('ALTER TABLE Purchase ADD COLUMN personAccount TEXT; ALTER TABLE Purchase ADD COLUMN reimbursedTransactionId INTEGER;');
    for (const name of ['ledger_Purchase_INSERT', 'ledger_Purchase_UPDATE']) {
      const trigger = db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name) as { sql: string } | undefined;
      const sql = trigger?.sql.trim().replace(/;$/, '') ?? '';
      if (!/;\s*END$/i.test(sql) || !sql.includes("'4430'")) throw new Error('Unexpected accounting trigger: ' + name);
      db.exec('DROP TRIGGER ' + name);
      db.exec(sql.replace(/END$/i, `INSERT INTO GeneralEntry (companyId,date,docNumber,debitAccount,creditAccount,amount,clientId,clientName,description,sourceType,sourceId) SELECT NEW.companyId,NEW.purchaseDate,TRIM(COALESCE(NEW.series,'')||' '||COALESCE(NEW.number,'')),'4430',NEW.personAccount,ROUND(NEW.sumWithVat,2),NEW.clientId,NEW.clientName,'Apmokėjo savo lėšomis: '||COALESCE(NEW.paidByName,''),'PURCHASE',NEW.id WHERE NEW.paidBy='PERSON' AND COALESCE(NEW.personAccount,'')<>'' AND ROUND(NEW.sumWithVat,2)!=0; END`));
    }
    // A deleted transfer no longer repays anything: the purchases are owed again.
    db.exec(`CREATE TRIGGER person_fund_Bank_DELETE AFTER DELETE ON BankTransaction BEGIN
      UPDATE Purchase SET reimbursedAt=NULL, reimbursedTransactionId=NULL WHERE companyId=OLD.companyId AND reimbursedTransactionId=OLD.id; END`);
    rebuildAuditTriggers(db, ['Purchase']);
    // companies whose standard rules already exist get the new one here, the others with their standard rules
    for (const c of db.prepare('SELECT companyId FROM BankRuleSeed').all() as { companyId: number }[]) addFundRules(db, c.companyId);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
  // Once, for companies whose standard rules already exist; a rule deleted later does not return.
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(CONTRIBUTIONS)) return;
    for (const c of db.prepare('SELECT companyId FROM BankRuleSeed').all() as { companyId: number }[]) addContributionRules(db, c.companyId);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(CONTRIBUTIONS);
  }).immediate();
}
