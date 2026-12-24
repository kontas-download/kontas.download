import type Database from 'better-sqlite3';

const VERSION = '2026-12-imas-v1';

// Client certificate of a company for the VMI i.MAS web service and the log of i.SAF transfers. A certificate being ordered is kept apart
// from the one in use, so a renewal does not interrupt sending. Private keys are stored encrypted only.
export function migrateImas(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS ImasCertificate(
        companyId INTEGER PRIMARY KEY REFERENCES Company(id) ON DELETE CASCADE,
        pendingKeyEncrypted TEXT NOT NULL DEFAULT '',
        pendingCsr TEXT NOT NULL DEFAULT '',
        keyEncrypted TEXT NOT NULL DEFAULT '',
        certificate TEXT NOT NULL DEFAULT '',
        validTo TEXT,
        environment TEXT NOT NULL DEFAULT 'OFF' CHECK(environment IN ('OFF','DEMO','PRODUCTION')),
        lastCheckedAt TEXT,
        lastError TEXT,
        updatedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
      CREATE TABLE IF NOT EXISTS IsafTransfer(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        environment TEXT NOT NULL CHECK(environment IN ('DEMO','PRODUCTION')),
        periodStart TEXT NOT NULL,
        periodEnd TEXT NOT NULL,
        at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        actorId INTEGER,
        action TEXT NOT NULL CHECK(action IN ('UPLOAD','CHECK','SUBMIT')),
        result TEXT NOT NULL,
        message TEXT NOT NULL DEFAULT '',
        requestNumber TEXT,
        trackingNumber TEXT,
        fileHash TEXT,
        details TEXT NOT NULL DEFAULT '{}');
      CREATE INDEX IF NOT EXISTS idx_isaf_transfer_period ON IsafTransfer(companyId,environment,periodStart,periodEnd,id);`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
