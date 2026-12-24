import type Database from 'better-sqlite3';

const VERSION = '2026-12-cost-objects-v1';

// Cost objects (projects, departments, vehicles) and the assignment of documents to them. The assignment is analytics only:
// it never changes the documents or their journal entries, so it works in closed periods too.
// CostAssignment.sourceType: 'SALE' | 'PURCHASE' | 'BANK' (sourceId = the document) or 'ENTRY' (sourceId = a manual GeneralEntry).
export function migrateCostObjects(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS CostObject(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'PROJECT' CHECK(kind IN ('PROJECT','DEPARTMENT','VEHICLE','OTHER')),
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(companyId, code));
      CREATE TABLE IF NOT EXISTS CostAssignment(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        sourceType TEXT NOT NULL CHECK(sourceType IN ('SALE','PURCHASE','BANK','ENTRY')),
        sourceId INTEGER NOT NULL,
        costObjectId INTEGER NOT NULL REFERENCES CostObject(id) ON DELETE CASCADE,
        PRIMARY KEY(companyId, sourceType, sourceId));
      CREATE INDEX IF NOT EXISTS CostAssignment_object ON CostAssignment(costObjectId);
      CREATE TRIGGER IF NOT EXISTS cost_Sale_DELETE AFTER DELETE ON Sale BEGIN DELETE FROM CostAssignment WHERE companyId=OLD.companyId AND sourceType='SALE' AND sourceId=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS cost_Purchase_DELETE AFTER DELETE ON Purchase BEGIN DELETE FROM CostAssignment WHERE companyId=OLD.companyId AND sourceType='PURCHASE' AND sourceId=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS cost_Bank_DELETE AFTER DELETE ON BankTransaction BEGIN DELETE FROM CostAssignment WHERE companyId=OLD.companyId AND sourceType='BANK' AND sourceId=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS cost_Entry_DELETE AFTER DELETE ON GeneralEntry WHEN OLD.sourceType='MANUAL' BEGIN DELETE FROM CostAssignment WHERE companyId=OLD.companyId AND sourceType='ENTRY' AND sourceId=OLD.id; END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
