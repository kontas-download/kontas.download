import type Database from 'better-sqlite3';

const VERSION = '2026-12-sales-offers-v1';

// Quotes (komerciniai pasiūlymai), sales orders (užsakymai) and pro forma invoices (išankstinės sąskaitos): customer documents
// without accounting entries until an invoice is issued from them (see sales-offers.ts). Additive only.
export function migrateSalesOffers(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS SalesOffer(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('QUOTE','ORDER','PROFORMA')),
        series TEXT NOT NULL,
        number TEXT NOT NULL,
        date TEXT NOT NULL,
        dueDate TEXT,
        clientId INTEGER REFERENCES Client(id) ON DELETE SET NULL,
        clientName TEXT NOT NULL,
        clientCode TEXT,
        clientVatCode TEXT,
        currencyCode TEXT NOT NULL DEFAULT 'EUR',
        sellerVatMode TEXT NOT NULL,
        sumWithoutVat REAL NOT NULL DEFAULT 0,
        vat REAL NOT NULL DEFAULT 0,
        sumWithVat REAL NOT NULL DEFAULT 0,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','SENT','ACCEPTED','REJECTED','CANCELLED','INVOICED')),
        sourceOfferId INTEGER REFERENCES SalesOffer(id) ON DELETE SET NULL,
        saleId INTEGER, -- no foreign key action: the trigger below clears it and reopens the offer
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(companyId, kind, series, number));
      CREATE INDEX IF NOT EXISTS SalesOffer_company ON SalesOffer(companyId, kind, date);
      CREATE TABLE IF NOT EXISTS SalesOfferItem(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        offerId INTEGER NOT NULL REFERENCES SalesOffer(id) ON DELETE CASCADE,
        itemName TEXT NOT NULL,
        itemCode TEXT,
        quantity REAL NOT NULL,
        price REAL NOT NULL,
        vatRate REAL NOT NULL DEFAULT 0,
        taxCode TEXT,
        sumWithoutVat REAL NOT NULL,
        sumWithVat REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS SalesOfferItem_offer ON SalesOfferItem(offerId);
      CREATE TABLE IF NOT EXISTS SalesOfferDelivery(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        offerId INTEGER NOT NULL REFERENCES SalesOffer(id) ON DELETE CASCADE,
        requestId TEXT NOT NULL,
        recipient TEXT NOT NULL,
        status TEXT NOT NULL,
        messageId TEXT,
        createdAt INTEGER NOT NULL,
        PRIMARY KEY(companyId, requestId));
      -- A deleted invoice frees the offer it was issued from: it can be invoiced again.
      CREATE TRIGGER IF NOT EXISTS sales_offer_Sale_DELETE AFTER DELETE ON Sale BEGIN
        UPDATE SalesOffer SET saleId=NULL, status='ACCEPTED', updatedAt=datetime('now') WHERE companyId=OLD.companyId AND saleId=OLD.id; END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
