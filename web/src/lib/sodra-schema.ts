import type Database from 'better-sqlite3';

const VERSION = '2026-12-sodra-v1';

// Data the Sodra notices (SAM, 1-SD, 2-SD) need and the employee card does not hold, and SAM as a tax calendar obligation
// (the CHECK of CompanyObligation lists the codes, so the table is rebuilt with its rows kept).
export function migrateSodra(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS SodraSettings(
        companyId INTEGER PRIMARY KEY REFERENCES Company(id) ON DELETE CASCADE,
        insurerCode TEXT, managerName TEXT, preparer TEXT);
      CREATE TABLE IF NOT EXISTS EmployeeSodra(
        employeeId INTEGER PRIMARY KEY REFERENCES Employee(id) ON DELETE CASCADE,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        firstName TEXT, lastName TEXT, insuranceSeries TEXT, insuranceNumber TEXT,
        foreigner INTEGER NOT NULL DEFAULT 0 CHECK(foreigner IN (0,1)), birthDate TEXT, foreignCode TEXT,
        professionCode TEXT, contractCode TEXT,
        endLaw TEXT, endLawName TEXT, endArticle TEXT, endPart TEXT, endPoint TEXT, endMonths REAL);
      CREATE TABLE CompanyObligation_new(companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE, code TEXT NOT NULL CHECK(code IN ('FR0600','FR0564','GPM313','GPM312','PLN204','SAM')), enabled INTEGER NOT NULL DEFAULT 0, period TEXT CHECK(period IN ('MONTH','QUARTER','HALF')), PRIMARY KEY(companyId,code));
      INSERT INTO CompanyObligation_new(companyId,code,enabled,period) SELECT companyId,code,enabled,period FROM CompanyObligation;
      DROP TABLE CompanyObligation;
      ALTER TABLE CompanyObligation_new RENAME TO CompanyObligation;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
