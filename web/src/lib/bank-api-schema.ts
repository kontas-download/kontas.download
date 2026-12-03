import type Database from 'better-sqlite3';

// Automatic bank import through a provider (first one: Enable Banking): per-company application credentials (private key encrypted), one-time
// authorization states, bank sessions and the linked accounts. Additive only; nothing runs until a company connects a bank.
export function migrateBankApi(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get('2026-12-bank-api-v1')) return;
    db.exec(`CREATE TABLE IF NOT EXISTS BankApiSettings(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'enablebanking',
        applicationId TEXT NOT NULL DEFAULT '',
        privateKeyEncrypted TEXT NOT NULL DEFAULT '',
        environment TEXT NOT NULL DEFAULT 'PRODUCTION' CHECK(environment IN ('PRODUCTION','SANDBOX')),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
        updatedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY(companyId, provider));
      CREATE TABLE IF NOT EXISTS BankApiAuthState(
        state TEXT PRIMARY KEY,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'enablebanking',
        aspspName TEXT NOT NULL,
        aspspCountry TEXT NOT NULL,
        createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
      CREATE TABLE IF NOT EXISTS BankApiSession(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'enablebanking',
        sessionId TEXT NOT NULL,
        aspspName TEXT NOT NULL,
        aspspCountry TEXT NOT NULL,
        validUntil TEXT,
        status TEXT NOT NULL DEFAULT 'AUTHORIZED',
        createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE(provider, sessionId));
      CREATE TABLE IF NOT EXISTS BankApiAccount(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'enablebanking',
        sessionRowId INTEGER NOT NULL REFERENCES BankApiSession(id) ON DELETE CASCADE,
        uid TEXT NOT NULL,
        iban TEXT NOT NULL DEFAULT '',
        currency TEXT,
        name TEXT,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
        syncFrom TEXT,
        lastSyncedAt TEXT,
        lastBookingDate TEXT,
        lastError TEXT,
        UNIQUE(companyId, provider, uid));
      CREATE INDEX IF NOT EXISTS idx_bank_api_session ON BankApiSession(companyId);`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run('2026-12-bank-api-v1');
  })();
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get('2026-12-bank-api-v2')) return;
    // per-account choice: 0 = only manual synchronization, 1 = also by the schedule
    db.exec('ALTER TABLE BankApiAccount ADD COLUMN autoSync INTEGER NOT NULL DEFAULT 1 CHECK(autoSync IN (0,1))');
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run('2026-12-bank-api-v2');
  })();
}
