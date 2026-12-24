import type Database from 'better-sqlite3';

const VERSION = '2026-12-approvals-v1';

// Approval of purchases in ordered steps, and comments on purchases and sales.
// ApprovalStep: the route of a company (who, in which order, from which amount). ApprovalRoute.sinceId: only purchases registered after
// the route was introduced are approved. PurchaseApproval: the steps of one purchase, copied from the route by a trigger, so that every
// way of registering a purchase (form, received document, XML) is covered. A change of the amounts, number or supplier starts over.
// Approval never blocks the books: a received invoice is recorded and declared on time whether or not somebody has agreed to pay it.
export function migrateApprovals(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    const copy = `INSERT INTO PurchaseApproval(companyId,purchaseId,position,userId)
        SELECT NEW.companyId, NEW.id, s.position, s.userId FROM ApprovalStep s WHERE s.companyId=NEW.companyId AND ABS(NEW.sumWithVat)>=s.fromAmount;`;
    const applies = `COALESCE(NEW.docType,'')<>'KS' AND EXISTS(SELECT 1 FROM ApprovalRoute r WHERE r.companyId=NEW.companyId AND NEW.id>r.sinceId)`;
    const changed = ['number', 'series', 'clientName', 'clientCode', 'companyId'].map(c => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')
      + ' OR ' + ['sumWithVat', 'sumWithoutVat'].map(c => `ABS(COALESCE(OLD.${c},0)-COALESCE(NEW.${c},0))>0.004`).join(' OR ');
    db.exec(`CREATE TABLE ApprovalRoute(
        companyId INTEGER PRIMARY KEY REFERENCES Company(id) ON DELETE CASCADE,
        sinceId INTEGER NOT NULL);
      CREATE TABLE ApprovalStep(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        userId INTEGER NOT NULL REFERENCES User(id),
        fromAmount REAL NOT NULL DEFAULT 0,
        PRIMARY KEY(companyId, position), UNIQUE(companyId, userId));
      CREATE TABLE PurchaseApproval(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        purchaseId INTEGER NOT NULL,
        position INTEGER NOT NULL,
        userId INTEGER NOT NULL REFERENCES User(id),
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
        decidedAt TEXT,
        PRIMARY KEY(purchaseId, position));
      CREATE INDEX idx_purchase_approval_open ON PurchaseApproval(companyId, status);
      CREATE TABLE DocumentComment(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        sourceType TEXT NOT NULL CHECK(sourceType IN ('SALE','PURCHASE')),
        sourceId INTEGER NOT NULL,
        kind TEXT NOT NULL DEFAULT 'COMMENT' CHECK(kind IN ('COMMENT','APPROVED','REJECTED','RESTARTED')),
        userId INTEGER,
        authorName TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
      CREATE INDEX idx_document_comment ON DocumentComment(companyId, sourceType, sourceId);
      CREATE TRIGGER approval_Purchase_INSERT AFTER INSERT ON Purchase WHEN ${applies} BEGIN ${copy} END;
      CREATE TRIGGER approval_Purchase_UPDATE AFTER UPDATE ON Purchase WHEN ${applies} AND (${changed}) BEGIN
        INSERT INTO DocumentComment(companyId,sourceType,sourceId,kind) SELECT NEW.companyId,'PURCHASE',NEW.id,'RESTARTED'
          WHERE EXISTS(SELECT 1 FROM PurchaseApproval WHERE purchaseId=NEW.id AND status<>'PENDING');
        DELETE FROM PurchaseApproval WHERE purchaseId=NEW.id;
        ${copy} END;
      CREATE TRIGGER approval_Purchase_DELETE AFTER DELETE ON Purchase BEGIN
        DELETE FROM PurchaseApproval WHERE purchaseId=OLD.id;
        DELETE FROM DocumentComment WHERE sourceType='PURCHASE' AND sourceId=OLD.id; END;
      CREATE TRIGGER comment_Sale_DELETE AFTER DELETE ON Sale BEGIN
        DELETE FROM DocumentComment WHERE sourceType='SALE' AND sourceId=OLD.id; END;`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}

/** SQL of the approval state of purchase `p`: NULL when no approval applies. */
export const APPROVAL_STATE = `(SELECT CASE WHEN COUNT(*)=0 THEN NULL WHEN SUM(ap.status='REJECTED')>0 THEN 'REJECTED' WHEN SUM(ap.status='PENDING')>0 THEN 'PENDING' ELSE 'APPROVED' END FROM PurchaseApproval ap WHERE ap.purchaseId=p.id)`;
