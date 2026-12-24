import type Database from 'better-sqlite3';

const VERSION = '2026-12-business-trips-v1';

// Business trips (komandiruotės) with per diems and the advance report: the advances paid to the person and the purchases they
// paid themselves are linked to the trip. The per diem entry is a GeneralEntry with sourceType 'TRIP' (see business-trips.ts).
// Additive only.
export function migrateBusinessTrips(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS BusinessTrip(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        employeeId INTEGER REFERENCES Employee(id) ON DELETE SET NULL,
        personName TEXT NOT NULL,
        personAccount TEXT,
        country TEXT NOT NULL DEFAULT 'LT',
        destination TEXT,
        purpose TEXT,
        orderNo TEXT,
        dateFrom TEXT NOT NULL,
        dateTo TEXT NOT NULL,
        dailyRate REAL NOT NULL DEFAULT 0,
        shortDays INTEGER NOT NULL DEFAULT 0,
        perDiem REAL NOT NULL DEFAULT 0,
        perDiemManual INTEGER NOT NULL DEFAULT 0,
        expenseAccount TEXT,
        reportDate TEXT,
        note TEXT,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE INDEX IF NOT EXISTS BusinessTrip_company ON BusinessTrip(companyId, dateFrom);
      CREATE TABLE IF NOT EXISTS BusinessTripLink(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        tripId INTEGER NOT NULL REFERENCES BusinessTrip(id) ON DELETE CASCADE,
        sourceType TEXT NOT NULL CHECK(sourceType IN ('PURCHASE','BANK')),
        sourceId INTEGER NOT NULL,
        PRIMARY KEY(companyId, sourceType, sourceId));
      CREATE INDEX IF NOT EXISTS BusinessTripLink_trip ON BusinessTripLink(tripId);
      CREATE TRIGGER IF NOT EXISTS trip_link_Purchase_DELETE AFTER DELETE ON Purchase BEGIN
        DELETE FROM BusinessTripLink WHERE companyId=OLD.companyId AND sourceType='PURCHASE' AND sourceId=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS trip_link_Bank_DELETE AFTER DELETE ON BankTransaction BEGIN
        DELETE FROM BusinessTripLink WHERE companyId=OLD.companyId AND sourceType='BANK' AND sourceId=OLD.id; END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
