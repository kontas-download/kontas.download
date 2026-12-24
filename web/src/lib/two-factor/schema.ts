import type Database from 'better-sqlite3';

const VERSION = '2026-12-two-factor-v1';

// Second step of signing in. The authenticator secret is stored encrypted, recovery codes only as hashes. A secret being set up
// (pendingEncrypted) does not count until the user confirms it with a code. lastStep keeps a used code from working twice.
export function migrateTwoFactor(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS UserTwoFactor(
        userId INTEGER PRIMARY KEY REFERENCES User(id) ON DELETE CASCADE,
        secretEncrypted TEXT NOT NULL DEFAULT '',
        pendingEncrypted TEXT NOT NULL DEFAULT '',
        enabledAt TEXT,
        lastStep INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS UserRecoveryCode(
        codeHash TEXT PRIMARY KEY,
        userId INTEGER NOT NULL REFERENCES User(id) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS idx_recovery_code_user ON UserRecoveryCode(userId);`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
