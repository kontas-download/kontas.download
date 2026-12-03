import type Database from 'better-sqlite3';

const VERSION = '2026-12-cash-orders-v1';

// Issued cash orders (IN = kasos pajamų orderis, OUT = kasos išlaidų orderis). A number is never reused: an order whose cash movement was
// removed or changed stays in the table and is shown as cancelled. `source` points to the movement: SETTLEMENT:id, BANK:id or ENTRY:id.
export function migrateCashOrders(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE CashOrder(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK(type IN ('IN','OUT')),
        number INTEGER NOT NULL CHECK(number>0),
        date TEXT NOT NULL,
        amount REAL NOT NULL CHECK(amount>0),
        party TEXT NOT NULL DEFAULT '',
        basis TEXT NOT NULL DEFAULT '',
        account TEXT NOT NULL,
        source TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        UNIQUE(companyId,type,number));
      CREATE INDEX idx_CashOrder_source ON CashOrder(companyId,source);
      CREATE TRIGGER cash_order_immutable BEFORE UPDATE ON CashOrder BEGIN SELECT RAISE(ABORT,'Cash orders cannot be edited'); END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
