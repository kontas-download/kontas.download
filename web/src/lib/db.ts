import { migrateDocuments } from './document-schema';
import { migratePurchaseCorrections } from './purchase-correction-schema';
import { migrateTax, migratePurchaseAccount, migrateSaleCorrections, migrateInvoiceArchive, migrateDeliveryArchiveStatus } from './tax-schema';
import { migrateControls, migrateAuditColumns, migrateAuditActor } from './control-schema';
import { extensions } from '../extensions/registry';
import { migrateApiAccess } from './api-schema';
import { migratePayments, migrateManualSettlements, migratePaymentGuards, migrateReminders, migrateTaxCalendar, migrateObligationSubmission, migrateRecurring, migratePurchaseSources } from './payment-schema';
import { migrateAccounting } from './accounting-schema';
import { migrateDocumentLanguage } from './document-language-schema';
import { migratePaymentAudit } from './data-transfer-schema';
import { migrateTaxCodes, migrateTaxCodeReview } from './tax-code-schema';
import { migrateUsers } from './user-schema';
import { migrateFixedAssets } from './assets-schema';
import { migrateInventory, migrateInventoryGuards, migratePurchaseWarehouse } from './inventory-schema';
import { migratePayroll, migratePayrollPayoutDate } from './payroll-schema';
import { migrateHr, migrateHrContacts, migrateHrLinks } from './hr-schema';
import { migrateClientCorrespondence, migrateMail } from './mail-schema';
import { migrateMailSignature } from './mail-signature';
import { migrateAutomation } from './automation-schema';
import { migrateBankApi } from './bank-api-schema';
import { migrateCashOrders } from './cash-schema';
import { migratePersonFund } from './person-fund-schema';
import { migrateBankRules } from './bank-rules-schema';
import { migrateBankRemainder } from './bank-remainder-schema';
import { migrateBankSyncNames } from './bank-sync/counterparty';
import { migratePurchaseDocuments } from './purchase-document-schema';
import { migrateDocumentInbox } from './document-inbox-schema';
import { migrateExchangeRates } from './exchange-rate-schema';
import { migratePurchaseItemPrices } from './purchase-item-price-repair-schema';
import Database from 'better-sqlite3';
import path from 'node:path';
let dbInstance: Database.Database | null = null;
export function getDb() {
  if (!dbInstance) {
    const configured = process.env.DATABASE_URL;
    let dbPath = configured?.startsWith('file:') ? configured.slice(5) : path.join(process.cwd(), 'prisma', 'dev.db');
    if (process.platform !== 'win32' && /^[a-zA-Z]:/.test(dbPath)) {
      dbPath = path.join(process.cwd(), 'prisma', 'dev.db');
    }
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.exec('CREATE TABLE IF NOT EXISTS AuthSession (tokenHash TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES User(id) ON DELETE CASCADE, expiresAt INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS idx_session_expiry ON AuthSession(expiresAt); CREATE TABLE IF NOT EXISTS LoginAttempt (email TEXT PRIMARY KEY, attempts INTEGER NOT NULL, resetAt INTEGER NOT NULL);');
    migrateAccounting(db);
    migrateDocuments(db);
    migrateTax(db);
    migratePurchaseAccount(db);
    migrateSaleCorrections(db);
    migratePurchaseCorrections(db);
    migrateInvoiceArchive(db);
    migratePayments(db);
    migrateManualSettlements(db);
    migratePaymentGuards(db);
    migrateReminders(db);
    migrateTaxCalendar(db);
    migrateObligationSubmission(db);
    migrateApiAccess(db);
    migrateRecurring(db);
    migratePurchaseSources(db);
    migrateControls(db);
    migrateDocumentLanguage(db);
    for (const extension of extensions) {
      try { extension.migrate?.(db); } catch (error) { console.error(`Extension "${extension.id}" migration failed and the extension is not usable until fixed:`, error); }
    }
    migrateAuditColumns(db);
    migratePaymentAudit(db);
    migrateTaxCodes(db);
    migrateTaxCodeReview(db);
    migrateFixedAssets(db);
    migrateInventory(db);
    migrateInventoryGuards(db);
    migratePayroll(db);
    migratePayrollPayoutDate(db);
    migrateUsers(db);
    migrateAuditActor(db);
    migrateDeliveryArchiveStatus(db);
    migratePurchaseWarehouse(db);
    migrateHr(db);
    migrateHrContacts(db);
    migrateHrLinks(db);
    migrateMail(db);
    migrateClientCorrespondence(db);
    migrateMailSignature(db);
    migrateAutomation(db);
    migratePurchaseDocuments(db);
    migrateDocumentInbox(db);
    migrateExchangeRates(db);
    migrateBankApi(db);
    migratePurchaseItemPrices(db);
    migrateBankSyncNames(db);
    migrateBankRules(db);
    migratePersonFund(db);
    migrateCashOrders(db);
    migrateBankRemainder(db);
    dbInstance = db;
  }
  return dbInstance;
}
