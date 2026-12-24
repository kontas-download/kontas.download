import type Database from 'better-sqlite3';

const VERSION = '2026-12-annual-statements-v1';

// Annual financial statements by company and year: the form set, the text parts, accounts moved to another line, and the figures as they were
// when approved. Also the filing to the Register of Legal Entities as a tax calendar obligation (the CHECK of CompanyObligation lists the codes,
// so the table is rebuilt with its rows kept). Must run after migrateSodra, which rebuilds the same table.
export function migrateAnnualStatements(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS AnnualStatement(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        year INTEGER NOT NULL,
        formSet TEXT NOT NULL CHECK(formSet IN ('MB38','MICRO')),
        precision TEXT NOT NULL DEFAULT 'EUR' CHECK(precision IN ('EUR','CENT')),
        details TEXT NOT NULL DEFAULT '{}', moves TEXT NOT NULL DEFAULT '{}',
        approvedOn TEXT, approvalDocument TEXT, snapshot TEXT,
        updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY(companyId, year));
      CREATE TABLE CompanyObligation_new(companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE, code TEXT NOT NULL CHECK(code IN ('FR0600','FR0564','GPM313','GPM312','PLN204','SAM','FS')), enabled INTEGER NOT NULL DEFAULT 0, period TEXT CHECK(period IN ('MONTH','QUARTER','HALF')), PRIMARY KEY(companyId,code));
      INSERT INTO CompanyObligation_new(companyId,code,enabled,period) SELECT companyId,code,enabled,period FROM CompanyObligation;
      DROP TABLE CompanyObligation;
      ALTER TABLE CompanyObligation_new RENAME TO CompanyObligation;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
