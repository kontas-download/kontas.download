import type Database from 'better-sqlite3';

const VERSION = '2026-12-vacations-v1';

// Annual leave: entitlement and the opening balance of unused days per employee, the leave register, and the vacation reserve
// entries (GeneralEntry sourceType 'VACATION_RESERVE', see vacations.ts). Additive only.
export function migrateVacations(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    const have = new Set((db.prepare('PRAGMA table_info(Employee)').all() as { name: string }[]).map(c => c.name));
    // Working days of annual leave per year (20 for a five-day week), and the unused days known on a date (the starting point).
    if (!have.has('vacationDaysPerYear')) db.exec('ALTER TABLE Employee ADD COLUMN vacationDaysPerYear REAL NOT NULL DEFAULT 20');
    if (!have.has('vacationBalanceDays')) db.exec('ALTER TABLE Employee ADD COLUMN vacationBalanceDays REAL');
    if (!have.has('vacationBalanceDate')) db.exec('ALTER TABLE Employee ADD COLUMN vacationBalanceDate TEXT');
    db.exec(`CREATE TABLE IF NOT EXISTS EmployeeVacation(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        employeeId INTEGER NOT NULL REFERENCES Employee(id) ON DELETE CASCADE,
        dateFrom TEXT NOT NULL,
        dateTo TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'ANNUAL' CHECK(kind IN ('ANNUAL','UNPAID','OTHER')),
        workDays REAL NOT NULL,
        dailyAverage REAL,
        pay REAL,
        note TEXT,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE INDEX IF NOT EXISTS EmployeeVacation_employee ON EmployeeVacation(employeeId, dateFrom);`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
