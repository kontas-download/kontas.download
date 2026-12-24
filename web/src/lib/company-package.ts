import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { codesFor } from './tax-codes';
import { TRIP_SOURCE, tripDoc } from './business-trips';
import { documentsRootFor } from './document-files';
import { ensureLocalFile, remotePut } from './document-remote';

// Company export package: one JSON file with everything that belongs to one company, so it can be restored as a NEW company.
// Deliberately excluded: SMTP settings (CompanyMailSettings, encrypted passwords), state system access data (CompanyApiCredential, ImasCertificate, same rule), the bank API connection (BankApiSettings, BankApiAuthState, BankApiSession, BankApiAccount: encrypted key and bank sessions, same rule), the filing logs (FilingAttempt, IsafTransfer), the approval route and open approval steps (ApprovalRoute, ApprovalStep, PurchaseApproval: they name users), the document mailbox settings (CompanyDocumentInbox, same rule), users, sessions, login attempts,
// the PDF invoice archive and supplier XML originals (evidence stays in the source database and its backups).
// Included: the purchase document originals (PurchaseDocument rows and the files themselves, base64 under data.documentFiles).
export const PACKAGE_FORMAT = 'kontas-company';
export const PACKAGE_VERSION = 1;
export const MAX_PACKAGE_BYTES = 120 * 1024 * 1024;
const MAX_ROWS = 500_000;
const MAX_TEXT = 1_000_000;

type Kind = 'i' | 'n' | 's';
type Spec = { columns: Record<string, Kind> };
const t = (cols: string): Record<string, Kind> => Object.fromEntries(cols.split(',').map(c => { const [name, kind] = c.split(':'); return [name, (kind || 's') as Kind]; }));

export const COMPANY_COLUMNS = t('id:i,name,code,vatCode,address,email,phone,bankName,bankIban,bankSwift,currencyCode,isVatPayer:i,taxMode,createdAt,updatedAt');
// Table name in the package -> database table, column kinds, and whether the rows are filtered by companyId directly.
export const TABLES: Record<string, Spec & { table: string; where: string; order: string }> = {
  taxPeriods: { table: 'CompanyTaxPeriod', where: 'companyId=?', order: 'effectiveFrom', columns: t('effectiveFrom,mode') },
  obligations: { table: 'CompanyObligation', where: 'companyId=?', order: 'code', columns: t('code,enabled:i,period') },
  obligationsDone: { table: 'ObligationDone', where: 'companyId=?', order: 'code,periodEnd', columns: t('code,periodEnd,doneAt:i,note') },
  obligationSubmissions: { table: 'ObligationSubmission', where: 'companyId=?', order: 'code,periodEnd', columns: t('code,periodEnd,submittedDate,registrationNo,note,createdAt:i') },
  chartOfAccounts: { table: 'ChartOfAccount', where: '1=1', order: 'code', columns: t('code,name') },
  clients: { table: 'Client', where: 'companyId=?', order: 'id', columns: t('id:i,externalId:i,name,code,vatCode,email,phone,address,city,countryName,createdAt,updatedAt,isVatPayer:i,documentLang,correspondenceEmail') },
  stockItems: { table: 'StockItem', where: 'companyId=?', order: 'id', columns: t('id:i,externalId:i,name,code,barcode,warehouseName,stock:n,remainder:n,price:n,cost:n,purchaseDate,clientName') },
  sales: { table: 'Sale', where: 'companyId=?', order: 'id', columns: t('id:i,externalId:i,series,number,saleDate,payUntil,statusName,warehouseName,clientId:i,clientName,clientCode,clientVatCode,sumWithoutVat:n,vat:n,sumWithVat:n,currencyCode,operationTypeName,notes,createdAt,sellerIsVatPayer:i,sellerVatMode,docType,originalSaleId:i,correctionReason') },
  saleItems: { table: 'SaleItem', where: 'saleId IN (SELECT id FROM Sale WHERE companyId=?)', order: 'id', columns: t('id:i,saleId:i,itemName,itemCode,quantity:n,price:n,priceWithVat:n,vatRate:n,sumWithoutVat:n,sumWithVat:n,warehouseName') },
  purchases: { table: 'Purchase', where: 'companyId=?', order: 'id', columns: t('id:i,externalId:i,series,number,purchaseDate,clientId:i,clientName,clientCode,sumWithoutVat:n,vat:n,sumWithVat:n,currencyCode,notes,createdAt,buyerVatMode,deductionPercent:n,deductibleVat:n,debitAccount,warehouseName,docType,originalPurchaseId:i,correctionReason,paidBy,paidByName,reimbursedAt,evidenceType,paymentMethod,cardLast4,cashRegisterNo,receiptNo,documentTime,personAccount') },
  // Originals of purchase documents (the files travel in data.documentFiles); confirmedBy is not exported (users are not in the package).
  purchaseDocuments: { table: 'PurchaseDocument', where: 'companyId=?', order: 'id', columns: t('purchaseId:i,fileName,mimeType,size:i,sha256,storagePath,source,sender,receivedAt,status,extractedJson,error,model,createdAt,confirmedAt,visualName,visualSha256,originalSender,role,paymentProof:i') },
  purchaseItems: { table: 'PurchaseItem', where: 'purchaseId IN (SELECT id FROM Purchase WHERE companyId=?)', order: 'id', columns: t('id:i,purchaseId:i,itemName,itemCode,quantity:n,price:n,sumWithoutVat:n,sumWithVat:n,vatRate:n') },
  bankTransactions: { table: 'BankTransaction', where: 'companyId=?', order: 'id', columns: t('id:i,externalId:i,date,number,clientName,clientCode,sum:n,correspondenceAccountCode,accountingBankInternalName,notes,importHash,importBatch,counterAccount') },
  bankRules: { table: 'BankRule', where: 'companyId=?', order: 'position,id', columns: t('position:i,direction,party,details,account,active:i') },
  paymentAllocations: { table: 'PaymentAllocation', where: 'companyId=?', order: 'id', columns: t('id:i,bankTransactionId:i,saleId:i,purchaseId:i,amount:n,createdAt:i') },
  manualSettlements: { table: 'ManualSettlement', where: 'companyId=?', order: 'id', columns: t('id:i,saleId:i,purchaseId:i,amount:n,date,method,note,createdAt:i') },
  payrolls: { table: 'Payroll', where: 'companyId=?', order: 'id', columns: t('id:i,externalId:i,year:i,month:i,sumWithVat:n,createdAt,postedInJournal:i') },
  payrollEmployees: { table: 'PayrollEmployee', where: 'payrollId IN (SELECT id FROM Payroll WHERE companyId=?)', order: 'id', columns: t('id:i,payrollId:i,employeeName,employeeCode,grossSalary:n,netSalary:n,gpm:n,sodraEmployee:n,sodraEmployer:n,position,payDate,npd:n,guaranteeFund:n,payOut:n') },
  // Breakdown of a payroll by payroll code (additions and deductions per employee) and the personnel reference books.
  payrollDetails: { table: 'PayrollDetail', where: 'payrollId IN (SELECT id FROM Payroll WHERE companyId=?)', order: 'id', columns: t('id:i,payrollId:i,employeeName,employeeCode,kind,code,name,amount:n,hours:n,days:n,payDate') },
  hrPositions: { table: 'HrPosition', where: 'companyId=?', order: 'name', columns: t('name') },
  payrollCodes: { table: 'PayrollCode', where: 'companyId=?', order: 'kind,code', columns: t('kind,code,name,printName,category,sortOrder:i') },
  workShifts: { table: 'WorkShift', where: 'companyId=?', order: 'name', columns: t('name,weekJson') },
  // Employees, monthly payroll runs (draft and posted), their lines and the append-only change log. All keys are optional on import.
  employees: { table: 'Employee', where: 'companyId=?', order: 'id', columns: t('id:i,name,personalCode,position,baseSalary:n,contractType,applyNpd:i,pensionAccumulation:i,accidentRate:n,startDate,endDate,active:i,createdAt,updatedAt,agreementNumber,agreementDate,email,phone,bankAccount,address,notes,employmentKind,clientId:i,vacationDaysPerYear:n,vacationBalanceDays:n,vacationBalanceDate') },
  // Letters module: templates and the log of sent letters (recipient address and text only, no credentials).
  // Automation switches (the run log stays in the source database; template links are restored, the rest is per company).
  automationSettings: { table: 'AutomationSettings', where: 'companyId=?', order: 'companyId', columns: t('recurringEnabled:i,remindersEnabled:i,reminderDays,reminderTemplateId:i,bankMatchEnabled:i,digestEnabled:i,digestWeekday:i,taxEnabled:i,taxDaysBefore:i,notifyEmail,updatedAt') },
  mailSignature: { table: 'CompanyMailSignature', where: 'companyId=?', order: 'companyId', columns: t('enabled:i,includeLogo:i,configJson,text,updatedAt') },
  mailTemplates: { table: 'MailTemplate', where: 'companyId=?', order: 'id', columns: t('id:i,name,subject,body,createdAt,updatedAt') },
  mailMessages: { table: 'MailMessage', where: 'companyId=?', order: 'id', columns: t('batchId,templateId:i,clientId:i,recipient,recipientName,subject,body,status,error,messageId,createdAt') },
  employeeLeaves: { table: 'EmployeeLeave', where: 'companyId=?', order: 'id', columns: t('employeeId:i,periodFrom,periodUntil,days:n,note') },
  payrollRuns: { table: 'PayrollRun', where: 'companyId=?', order: 'id', columns: t('id:i,year:i,month:i,status,payoutDate,paramsJson,rulesProvisional:i,verifiedAt,verifiedBy:i,payrollId:i,createdBy:i,createdAt,updatedAt') },
  payrollRunLines: { table: 'PayrollRunLine', where: 'companyId=?', order: 'id', columns: t('id:i,runId:i,employeeId:i,employeeName,employeeCode,gross:n,ytdGrossBefore:n,ytdSodraBaseBefore:n,settingsJson,calcJson,overridesJson,resultJson,sodraBase:n,npd:n,gpm:n,employeeContributions:n,net:n,employerContributions:n') },
  payrollLogs: { table: 'PayrollLog', where: 'companyId=?', order: 'id', columns: t('id:i,runId:i,lineId:i,employeeName,action,field,calculatedValue:n,oldValue:n,newValue:n,reason,actorId:i,createdAt') },
  generalEntries: { table: 'GeneralEntry', where: 'companyId=?', order: 'id', columns: t('id:i,date,docNumber,debitAccount,creditAccount,amount:n,clientId:i,clientName,description,sourceType,sourceId:i,createdAt,updatedAt') },
  cashOrders: { table: 'CashOrder', where: 'companyId=?', order: 'id', columns: t('type,number:i,date,amount:n,party,basis,account,source,createdAt:i') },
  recurringInvoices: { table: 'RecurringInvoice', where: 'companyId=?', order: 'id', columns: t('id:i,name,clientId:i,series,frequency,nextDate,anchorDay:i,endDate,payDays:i,notes,itemsJson,active:i,createdAt:i,autoMode') },
  recurringRuns: { table: 'RecurringRun', where: 'recurringId IN (SELECT id FROM RecurringInvoice WHERE companyId=?)', order: 'recurringId,periodDate', columns: t('recurringId:i,periodDate,saleId:i,createdAt:i') },
  // Delivery and reminder logs keep the recipient address and status only; no credentials exist in these tables.
  invoiceDeliveries: { table: 'InvoiceDelivery', where: 'companyId=?', order: 'createdAt,requestId', columns: t('saleId:i,requestId,recipient,status,messageId,createdAt:i') },
  reminderLogs: { table: 'ReminderLog', where: 'companyId=?', order: 'createdAt,requestId', columns: t('saleId:i,requestId,recipient,status,messageId,balance:n,createdAt:i') },
  // i.SAF tax codes assigned to lines (itemId is a SaleItem id for SALE, a PurchaseItem id for PURCHASE).
  taxLineCodes: { table: 'TaxLineCode', where: 'companyId=?', order: 'kind,itemId', columns: t('kind,itemId:i,taxCode,note,updatedAt:i') },
  // Documents whose codes were dropped by an edit and still wait for the accountant's review.
  taxCodeReviews: { table: 'TaxCodeReview', where: 'companyId=?', order: 'kind,docId', columns: t('kind,docId:i,dropped,createdAt:i') },
  // Inventory (settings, append-only movements, FIFO layers) and the fixed asset register with its postings and change log.
  inventorySettings: { table: 'InventorySettings', where: 'companyId=?', order: 'companyId', columns: t('method,inventoryAccount,cogsAccount,startDate,updatedAt,updatedBy:i') },
  inventoryMovements: { table: 'InventoryMovement', where: 'companyId=?', order: 'id', columns: t('id:i,stockItemId:i,date,kind,method,quantity:n,amount:n,unitCost:n,balanceQty:n,balanceValue:n,debitAccount,creditAccount,sourceType,sourceId:i,sourceLineId:i,docNumber,reason,actorId:i,createdAt') },
  inventoryLayers: { table: 'InventoryLayer', where: 'companyId=?', order: 'id', columns: t('id:i,stockItemId:i,movementId:i,date,quantity:n,remainingQty:n,remainingValue:n') },
  fixedAssetSettings: { table: 'FixedAssetSettings', where: 'companyId=?', order: 'companyId', columns: t('defaultMethod,updatedAt,updatedBy:i') },
  fixedAssets: { table: 'FixedAsset', where: 'companyId=?', order: 'id', columns: t('id:i,code,name,category,acquisitionDate,commissioningDate,cost:n,residualValue:n,usefulLifeMonths:i,method,decliningFactor:n,assetAccount,accumulatedAccount,expenseAccount,disposalAccount,disposedAt,disposalProceeds:n,disposalReason,notes,createdAt,updatedAt,updatedBy:i') },
  fixedAssetPostings: { table: 'FixedAssetPosting', where: 'companyId=?', order: 'id', columns: t('id:i,assetId:i,period,date,kind,method,amount:n,bookValueAfter:n,debitAccount,creditAccount,docNumber,description,actorId:i,createdAt') },
  fixedAssetChanges: { table: 'FixedAssetChange', where: 'companyId=?', order: 'id', columns: t('id:i,assetId:i,field,oldValue,newValue,reason,actorId:i,createdAt') },
  // Amounts of foreign currency purchases as printed on the document (the basis of the currency revaluation).
  purchaseForeignAmounts: { table: 'PurchaseForeignAmount', where: 'companyId=?', order: 'purchaseId', columns: t('purchaseId:i,currency,rate:n,rateDate,rateSource,net:n,vat:n,gross:n') },
  // Vehicles: norms, trip log, fuel fills and measured tank balances.
  vehicles: { table: 'Vehicle', where: 'companyId=?', order: 'id', columns: t('id:i,plate,name,fuel,startDate,startOdometer:i,startTank:n,active:i,createdAt') },
  vehicleNorms: { table: 'VehicleNorm', where: 'companyId=?', order: 'vehicleId,validFrom', columns: t('vehicleId:i,validFrom,norm:n,orderNo') },
  vehicleTrips: { table: 'VehicleTrip', where: 'companyId=?', order: 'id', columns: t('vehicleId:i,date,driver,route,purpose,odometerFrom:i,odometerTo:i,private:i') },
  vehicleFuel: { table: 'VehicleFuel', where: 'companyId=?', order: 'id', columns: t('vehicleId:i,date,quantity:n,amount:n,purchaseId:i,note') },
  // Sodra notices: the insurer's details and the employees' notice data.
  annualStatements: { table: 'AnnualStatement', where: 'companyId=?', order: 'year', columns: t('year:i,formSet,precision,details,moves,approvedOn,approvalDocument,snapshot,updatedAt') },
  sodraSettings: { table: 'SodraSettings', where: 'companyId=?', order: 'companyId', columns: t('insurerCode,managerName,preparer') },
  employeeSodra: { table: 'EmployeeSodra', where: 'companyId=?', order: 'employeeId', columns: t('employeeId:i,firstName,lastName,insuranceSeries,insuranceNumber,foreigner:i,birthDate,foreignCode,professionCode,contractCode,endLaw,endLawName,endArticle,endPart,endPoint,endMonths:n') },
  vehicleTanks: { table: 'VehicleTank', where: 'companyId=?', order: 'vehicleId,month', columns: t('vehicleId:i,month,tankEnd:n') },
  // Answers of VIES about counterparties' VAT codes (evidence for 0 % supplies).
  viesChecks: { table: 'ViesCheck', where: 'companyId=?', order: 'id', columns: t('vatCode,valid:i,name,address,consultationNumber,requesterVatCode,checkedAt') },
  // Cost objects with the documents assigned to them, the leave register, business trips, and quotes / orders / pro forma invoices.
  costObjects: { table: 'CostObject', where: 'companyId=?', order: 'id', columns: t('id:i,code,name,kind,active:i,createdAt') },
  costAssignments: { table: 'CostAssignment', where: 'companyId=?', order: 'sourceType,sourceId', columns: t('sourceType,sourceId:i,costObjectId:i') },
  // Comments and approval decisions as written; the author stays as a name, because users are not in the package.
  documentComments: { table: 'DocumentComment', where: 'companyId=?', order: 'id', columns: t('sourceType,sourceId:i,kind,authorName,text,createdAt') },
  employeeVacations: { table: 'EmployeeVacation', where: 'companyId=?', order: 'id', columns: t('employeeId:i,dateFrom,dateTo,kind,workDays:n,dailyAverage:n,pay:n,note,createdAt') },
  businessTrips: { table: 'BusinessTrip', where: 'companyId=?', order: 'id', columns: t('id:i,employeeId:i,personName,personAccount,country,destination,purpose,orderNo,dateFrom,dateTo,dailyRate:n,shortDays:i,perDiem:n,perDiemManual:i,expenseAccount,reportDate,note,createdAt') },
  businessTripLinks: { table: 'BusinessTripLink', where: 'companyId=?', order: 'sourceType,sourceId', columns: t('tripId:i,sourceType,sourceId:i') },
  salesOffers: { table: 'SalesOffer', where: 'companyId=?', order: 'id', columns: t('id:i,kind,series,number,date,dueDate,clientId:i,clientName,clientCode,clientVatCode,currencyCode,sellerVatMode,sumWithoutVat:n,vat:n,sumWithVat:n,notes,status,sourceOfferId:i,saleId:i,createdAt,updatedAt') },
  salesOfferItems: { table: 'SalesOfferItem', where: 'offerId IN (SELECT id FROM SalesOffer WHERE companyId=?)', order: 'id', columns: t('offerId:i,itemName,itemCode,quantity:n,price:n,vatRate:n,taxCode,sumWithoutVat:n,sumWithVat:n') },
  salesOfferDeliveries: { table: 'SalesOfferDelivery', where: 'companyId=?', order: 'createdAt,requestId', columns: t('offerId:i,requestId,recipient,status,messageId,createdAt:i') },
  auditHistory: { table: 'AccountingAudit', where: 'companyId=?', order: 'id', columns: t('id:i,entity,recordId:i,action,beforeJson,afterJson,actorId:i,createdAt') },
};

type Row = Record<string, unknown>;
export interface DocumentFile { sha256: string; data: string }
export interface PackageData { company: Row; accountingLock: { lockedThrough: string | null; reason: string } | null; documentFiles?: DocumentFile[]; [table: string]: unknown }
const STORAGE_PATH = /^\d+\/\d{4}\/([0-9a-f]{64})\.(pdf|jpg|png|webp|xml)$/;
const SHA256 = /^[0-9a-f]{64}$/;
// The PDF kept beside an XML e-invoice lives next to it, named by its own hash.
const visualPath = (storagePath: string, sha: string) => storagePath.replace(/[^/]+$/, `${sha}.pdf`);
export interface CompanyPackage { format: string; version: number; exportedAt: string; appVersion: string; checksum: string; data: PackageData }

// Keys sorted at every level; arrays keep their order. The checksum is the SHA-256 of this text.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalJson((value as Row)[k])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
}
export const packageChecksum = (data: unknown) => crypto.createHash('sha256').update(canonicalJson(data)).digest('hex');

export function appVersion(): string {
  try { return String(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).version || 'unknown'); } catch { return 'unknown'; }
}

export function exportCompany(db: Database.Database, companyId: number): CompanyPackage {
  const read = () => {
    const company = db.prepare(`SELECT ${Object.keys(COMPANY_COLUMNS).join(',')} FROM Company WHERE id=?`).get(companyId) as Row | undefined;
    if (!company) throw new Error('COMPANY_NOT_FOUND');
    const data: PackageData = { company, accountingLock: (db.prepare('SELECT lockedThrough,reason FROM AccountingLock WHERE companyId=?').get(companyId) as PackageData['accountingLock']) || null };
    for (const [key, spec] of Object.entries(TABLES)) {
      const sql = `SELECT ${Object.keys(spec.columns).map(c => '"' + c + '"').join(',')} FROM ${spec.table} WHERE ${spec.where} ORDER BY ${spec.order}`;
      data[key] = spec.where.includes('?') ? db.prepare(sql).all(companyId) : db.prepare(sql).all();
    }
    // Files of the exported documents, one entry per distinct hash; a row whose file is missing on disk is exported without it.
    const root = documentsRootFor(db.name);
    const files = new Map<string, string>();
    for (const row of data.purchaseDocuments as Row[]) {
      const sha = String(row.sha256), rel = String(row.storagePath);
      if (files.has(sha) || !STORAGE_PATH.test(rel)) continue;
      const full = path.resolve(root, rel);
      if (!full.startsWith(path.resolve(root) + path.sep) || !ensureLocalFile(root, rel)) continue;
      const bytes = fs.readFileSync(full);
      if (crypto.createHash('sha256').update(bytes).digest('hex') === sha) files.set(sha, bytes.toString('base64'));
      const vsha = typeof row.visualSha256 === 'string' && SHA256.test(row.visualSha256) ? row.visualSha256 : null;
      const vfull = vsha ? path.resolve(root, visualPath(rel, vsha)) : null;
      if (vsha && vfull && !files.has(vsha) && vfull.startsWith(path.resolve(root) + path.sep) && ensureLocalFile(root, visualPath(rel, vsha!))) {
        const vbytes = fs.readFileSync(vfull);
        if (crypto.createHash('sha256').update(vbytes).digest('hex') === vsha) files.set(vsha, vbytes.toString('base64'));
      }
    }
    data.documentFiles = [...files].map(([sha256, content]) => ({ sha256, data: content }));
    return data;
  };
  // A read transaction gives one consistent snapshot even while others write.
  const data = db.transaction(read).deferred();
  return { format: PACKAGE_FORMAT, version: PACKAGE_VERSION, exportedAt: new Date().toISOString(), appVersion: appVersion(), checksum: packageChecksum(data), data };
}

export interface Problem { code: string; message: string; params?: Record<string, string | number> }
export interface ImportOptions { commit: boolean; name?: string; allowDuplicateCode?: boolean; actorId?: number | null }
export interface ImportResult { ok: boolean; committed: boolean; companyId: number | null; companyName: string; counts: Record<string, number>; problems: Problem[]; warnings: Problem[]; accountsAdded: number }

const problem = (code: string, message: string, params?: Problem['params']): Problem => ({ code, message, params });
class Rollback extends Error {}

function checkRows(key: string, rows: unknown, columns: Record<string, Kind>, problems: Problem[]): Row[] {
  if (!Array.isArray(rows)) { problems.push(problem('badTable', `Skyrius ${key} turi būti masyvas`, { table: key })); return []; }
  if (rows.length > MAX_ROWS) { problems.push(problem('tooManyRows', `Skyrius ${key}: per daug eilučių`, { table: key })); return []; }
  rows.forEach((row, index) => {
    if (problems.length > 50) return;
    if (!row || typeof row !== 'object' || Array.isArray(row)) { problems.push(problem('badRow', `${key}[${index}]: tikimasi objekto`, { table: key, index })); return; }
    for (const [field, value] of Object.entries(row as Row)) {
      const kind = Object.hasOwn(columns, field) ? columns[field] : undefined;
      if (!kind) { problems.push(problem('unknownField', `${key}[${index}]: nežinomas laukas ${field}`, { table: key, index, field })); continue; }
      if (value === null) continue;
      const fits = kind === 's' ? typeof value === 'string' && value.length <= MAX_TEXT : kind === 'i' ? Number.isSafeInteger(value) : typeof value === 'number' && Number.isFinite(value);
      if (!fits) problems.push(problem('badValue', `${key}[${index}].${field}: neteisinga reikšmė`, { table: key, index, field }));
    }
  });
  return rows as Row[];
}

// Validates the package and imports it as a NEW company inside one transaction. Without commit the transaction is rolled back,
// so the preview runs every database rule (triggers, constraints) exactly as the real import would.
export function importCompanyPackage(db: Database.Database, input: unknown, options: ImportOptions): ImportResult {
  const problems: Problem[] = [], warnings: Problem[] = [];
  const result = (extra: Partial<ImportResult> = {}): ImportResult => ({ ok: problems.length === 0, committed: false, companyId: null, companyName: '', counts: {}, problems, warnings, accountsAdded: 0, ...extra });
  const pkg = input as Partial<CompanyPackage> | null;
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg) || pkg.format !== PACKAGE_FORMAT) { problems.push(problem('badFormat', 'Tai nėra kontas.download įmonės paketas')); return result(); }
  if (pkg.version !== PACKAGE_VERSION) { problems.push(problem('badVersion', `Nepalaikoma paketo versija: ${String(pkg.version)}`, { version: String(pkg.version) })); return result(); }
  const data = pkg.data as PackageData | undefined;
  if (!data || typeof data !== 'object' || Array.isArray(data)) { problems.push(problem('badFormat', 'Pakete nėra duomenų')); return result(); }
  if (typeof pkg.checksum !== 'string' || pkg.checksum !== packageChecksum(data)) { problems.push(problem('badChecksum', 'Kontrolinė suma nesutampa: failas pažeistas (kontrolinė suma saugo nuo failo gedimo, o ne nuo tyčinio klastojimo)')); return result(); }

  for (const key of Object.keys(data)) if (key !== 'company' && key !== 'accountingLock' && key !== 'documentFiles' && !Object.hasOwn(TABLES, key)) problems.push(problem('unknownTable', `Nežinomas skyrius ${key}`, { table: key }));
  const company = data.company;
  if (!company || typeof company !== 'object' || Array.isArray(company)) problems.push(problem('badFormat', 'Pakete nėra įmonės'));
  else checkRows('company', [company], COMPANY_COLUMNS, problems);
  const lock = data.accountingLock;
  if (lock !== null && lock !== undefined && (typeof lock !== 'object' || (lock.lockedThrough !== null && typeof lock.lockedThrough !== 'string') || typeof lock.reason !== 'string')) problems.push(problem('badValue', 'accountingLock: neteisinga reikšmė', { table: 'accountingLock', index: 0, field: 'lockedThrough' }));
  if (lock && typeof lock === 'object' && typeof lock.lockedThrough === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(lock.lockedThrough)) problems.push(problem('badValue', 'accountingLock: neteisinga data', { table: 'accountingLock', index: 0, field: 'lockedThrough' }));
  // Document files: every entry must be base64 whose SHA-256 equals the stated hash (the originals are evidence and must not change).
  const documentFiles = new Map<string, Buffer>();
  const filesField = data.documentFiles ?? [];
  if (!Array.isArray(filesField)) problems.push(problem('badTable', 'Skyrius documentFiles turi būti masyvas', { table: 'documentFiles' }));
  else filesField.forEach((f, index) => {
    const ok = f && typeof f === 'object' && typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/.test(f.sha256) && typeof f.data === 'string';
    const bytes = ok ? Buffer.from(f.data, 'base64') : null;
    if (!bytes || crypto.createHash('sha256').update(bytes).digest('hex') !== f.sha256) problems.push(problem('badDocumentFile', `documentFiles[${index}]: failas pažeistas arba kontrolinė suma nesutampa`, { table: 'documentFiles', index }));
    else documentFiles.set(f.sha256, bytes);
  });
  const rows: Record<string, Row[]> = {};
  for (const [key, spec] of Object.entries(TABLES)) rows[key] = checkRows(key, data[key] ?? [], spec.columns, problems);
  if (problems.length) return result();

  const newName = (options.name?.trim() || String(company.name || '').trim()).slice(0, 200);
  if (!newName) problems.push(problem('nameRequired', 'Nurodykite naujos įmonės pavadinimą'));
  else if (db.prepare('SELECT 1 FROM Company WHERE LOWER(TRIM(name))=LOWER(?)').get(newName)) problems.push(problem('nameTaken', `Įmonė „${newName}“ jau egzistuoja: nurodykite kitą pavadinimą`, { name: newName }));
  const code = typeof company.code === 'string' ? company.code.trim() : '', vatCode = typeof company.vatCode === 'string' ? company.vatCode.trim() : '';
  const twin = (code || vatCode) && db.prepare("SELECT name FROM Company WHERE (?<>'' AND TRIM(COALESCE(code,''))=?) OR (?<>'' AND UPPER(TRIM(COALESCE(vatCode,'')))=UPPER(?)) LIMIT 1").get(code, code, vatCode, vatCode) as { name: string } | undefined;
  if (twin && !options.allowDuplicateCode) problems.push(problem('codeTaken', `Įmonė su tuo pačiu kodu arba PVM kodu jau yra („${twin.name}“). Importas sukurs kopiją tik aiškiai patvirtinus`, { name: twin.name }));
  else if (twin) warnings.push(problem('codeDuplicate', `Kodas arba PVM kodas sutampa su įmone „${twin.name}“`, { name: twin.name }));

  // Referential integrity inside the package.
  const ids = (key: string) => new Set(rows[key].map(r => r.id as number));
  const unique = (key: string) => { const s = ids(key); if (s.size !== rows[key].length || s.has(undefined as unknown as number) || s.has(null as unknown as number)) problems.push(problem('duplicateId', `Skyrius ${key}: identifikatorių nėra arba jie kartojasi`, { table: key })); return s; };
  const clientIds = unique('clients'), saleIds = unique('sales'), purchaseIds = unique('purchases'), bankIds = unique('bankTransactions'), payrollIds = unique('payrolls'), recurringIds = unique('recurringInvoices');
  unique('saleItems'); unique('purchaseItems'); unique('payrollEmployees'); unique('payrollDetails'); unique('generalEntries'); unique('paymentAllocations'); unique('manualSettlements'); unique('stockItems'); const stockIds = ids('stockItems'), movementIds = unique('inventoryMovements'), assetIds = unique('fixedAssets'); unique('inventoryLayers'); unique('fixedAssetPostings'); unique('fixedAssetChanges'); const employeeIds = unique('employees'), runIds = unique('payrollRuns'); unique('payrollRunLines'); unique('payrollLogs');
  const saleById = new Map(rows.sales.map(s => [s.id, s])), purchaseById = new Map(rows.purchases.map(p => [p.id, p]));
  const broken = (table: string, index: number, field: string) => problems.push(problem('brokenLink', `${table}[${index}].${field}: nuoroda į neegzistuojantį įrašą`, { table, index, field }));
  rows.sales.forEach((s, i) => { if (s.originalSaleId != null && (!saleById.has(s.originalSaleId) || (saleById.get(s.originalSaleId)!.docType ?? 'SF') !== 'SF' || saleById.get(s.originalSaleId)!.originalSaleId != null || ((s.docType ?? 'SF') !== 'KS' && (s.docType ?? 'SF') !== 'SF'))) broken('sales', i, 'originalSaleId'); }); // KS = credit note, SF with an original = debit note
  rows.purchases.forEach((p, i) => { if (p.originalPurchaseId != null && (!purchaseById.has(p.originalPurchaseId) || (purchaseById.get(p.originalPurchaseId)!.docType ?? 'SF') !== 'SF' || p.docType !== 'KS')) broken('purchases', i, 'originalPurchaseId'); });
  rows.inventoryMovements.forEach((r, i) => {
    if (!stockIds.has(r.stockItemId as number)) broken('inventoryMovements', i, 'stockItemId');
    if (r.sourceId != null && r.sourceType === 'SALE' && !saleIds.has(r.sourceId as number)) broken('inventoryMovements', i, 'sourceId');
    if (r.sourceId != null && r.sourceType === 'PURCHASE' && !purchaseIds.has(r.sourceId as number)) broken('inventoryMovements', i, 'sourceId');
  });
  rows.inventoryLayers.forEach((r, i) => { if (!stockIds.has(r.stockItemId as number)) broken('inventoryLayers', i, 'stockItemId'); if (!movementIds.has(r.movementId as number)) broken('inventoryLayers', i, 'movementId'); });
  for (const key of ['fixedAssetPostings', 'fixedAssetChanges']) rows[key].forEach((r, i) => { if (!assetIds.has(r.assetId as number)) broken(key, i, 'assetId'); });
  const seenDocuments = new Set<string>();
  rows.purchaseDocuments.forEach((r, i) => {
    const match = typeof r.storagePath === 'string' ? STORAGE_PATH.exec(r.storagePath) : null;
    if (!match || match[1] !== r.sha256) problems.push(problem('badValue', `purchaseDocuments[${i}].storagePath: neteisingas failo kelias`, { table: 'purchaseDocuments', index: i, field: 'storagePath' }));
    if (r.purchaseId != null && !purchaseIds.has(r.purchaseId as number)) broken('purchaseDocuments', i, 'purchaseId');
    if (seenDocuments.has(String(r.sha256))) problems.push(problem('duplicateId', `purchaseDocuments[${i}]: dokumentas pakete kartojasi`, { table: 'purchaseDocuments', index: i, field: 'sha256' }));
    seenDocuments.add(String(r.sha256));
    if (r.visualSha256 != null && (typeof r.visualSha256 !== 'string' || !SHA256.test(r.visualSha256))) problems.push(problem('badValue', `purchaseDocuments[${i}].visualSha256: neteisinga kontrolinė suma`, { table: 'purchaseDocuments', index: i, field: 'visualSha256' }));
  });
  rows.saleItems.forEach((r, i) => { if (!saleIds.has(r.saleId as number)) broken('saleItems', i, 'saleId'); });
  rows.purchaseItems.forEach((r, i) => { if (!purchaseIds.has(r.purchaseId as number)) broken('purchaseItems', i, 'purchaseId'); });
  rows.payrollEmployees.forEach((r, i) => { if (!payrollIds.has(r.payrollId as number)) broken('payrollEmployees', i, 'payrollId'); });
  rows.payrollDetails.forEach((r, i) => { if (!payrollIds.has(r.payrollId as number)) broken('payrollDetails', i, 'payrollId'); });
  rows.payrollRuns.forEach((r, i) => { if (r.payrollId != null && !payrollIds.has(r.payrollId as number)) broken('payrollRuns', i, 'payrollId'); if (r.status === 'POSTED' && r.payrollId == null) broken('payrollRuns', i, 'payrollId'); });
  rows.employeeLeaves.forEach((r, i) => { if (!employeeIds.has(r.employeeId as number)) broken('employeeLeaves', i, 'employeeId'); });
  rows.payrollRunLines.forEach((r, i) => { if (!runIds.has(r.runId as number)) broken('payrollRunLines', i, 'runId'); if (!employeeIds.has(r.employeeId as number)) broken('payrollRunLines', i, 'employeeId'); });
  for (const key of ['paymentAllocations', 'manualSettlements']) rows[key].forEach((r, i) => {
    if (key === 'paymentAllocations' && !bankIds.has(r.bankTransactionId as number)) broken(key, i, 'bankTransactionId');
    if ((r.saleId == null) === (r.purchaseId == null)) broken(key, i, 'saleId');
    else if (r.saleId != null && !saleIds.has(r.saleId as number)) broken(key, i, 'saleId');
    else if (r.purchaseId != null && !purchaseIds.has(r.purchaseId as number)) broken(key, i, 'purchaseId');
  });
  const saleItemIds = new Set(rows.saleItems.map(r => r.id)), purchaseItemIds = new Set(rows.purchaseItems.map(r => r.id));
  const codeKeys = new Set<string>();
  rows.taxLineCodes.forEach((r, i) => {
    if (r.kind !== 'SALE' && r.kind !== 'PURCHASE') { problems.push(problem('badValue', `taxLineCodes[${i}].kind: tikimasi SALE arba PURCHASE`, { table: 'taxLineCodes', index: i, field: 'kind' })); return; }
    if (!(r.kind === 'SALE' ? saleItemIds : purchaseItemIds).has(r.itemId)) broken('taxLineCodes', i, 'itemId');
    if (typeof r.taxCode !== 'string' || !codesFor(r.kind).includes(r.taxCode)) problems.push(problem('badTaxCode', `taxLineCodes[${i}]: kodas ${String(r.taxCode)} netaikomas ${r.kind === 'SALE' ? 'pardavimams' : 'pirkimams'}`, { table: 'taxLineCodes', index: i, field: 'taxCode' }));
    const key = `${r.kind}|${r.itemId}`;
    if (codeKeys.has(key)) problems.push(problem('duplicateTaxCode', `taxLineCodes[${i}]: eilutė pakete jau turi kodą`, { table: 'taxLineCodes', index: i, field: 'itemId' }));
    codeKeys.add(key);
  });
  const objectIds = unique('costObjects'), tripIds = unique('businessTrips'), offerIds = unique('salesOffers');
  const manualEntryIds = new Set(rows.generalEntries.filter(r => r.sourceType === 'MANUAL').map(r => r.id));
  const linkable: Record<string, Set<unknown>> = { SALE: saleIds, PURCHASE: purchaseIds, BANK: bankIds, ENTRY: manualEntryIds };
  rows.purchaseForeignAmounts.forEach((r, i) => { if (!purchaseIds.has(r.purchaseId as number)) broken('purchaseForeignAmounts', i, 'purchaseId'); });
  rows.costAssignments.forEach((r, i) => { if (!objectIds.has(r.costObjectId as number)) broken('costAssignments', i, 'costObjectId'); if (!linkable[String(r.sourceType)]?.has(r.sourceId)) broken('costAssignments', i, 'sourceId'); });
  rows.documentComments.forEach((r, i) => { if (!['SALE', 'PURCHASE'].includes(String(r.sourceType)) || !linkable[String(r.sourceType)].has(r.sourceId)) broken('documentComments', i, 'sourceId'); });
  rows.employeeSodra.forEach((r, i) => { if (!employeeIds.has(r.employeeId as number)) broken('employeeSodra', i, 'employeeId'); });
  const vehicleIds = unique('vehicles');
  for (const key of ['vehicleNorms', 'vehicleTrips', 'vehicleFuel', 'vehicleTanks']) rows[key].forEach((r, i) => { if (!vehicleIds.has(r.vehicleId as number)) broken(key, i, 'vehicleId'); });
  rows.vehicleFuel.forEach((r, i) => { if (r.purchaseId != null && !purchaseIds.has(r.purchaseId as number)) broken('vehicleFuel', i, 'purchaseId'); });
  rows.employeeVacations.forEach((r, i) => { if (!employeeIds.has(r.employeeId as number)) broken('employeeVacations', i, 'employeeId'); });
  rows.businessTrips.forEach((r, i) => { if (r.employeeId != null && !employeeIds.has(r.employeeId as number)) broken('businessTrips', i, 'employeeId'); });
  rows.businessTripLinks.forEach((r, i) => { if (!tripIds.has(r.tripId as number)) broken('businessTripLinks', i, 'tripId'); if (r.sourceType === 'ENTRY' || !linkable[String(r.sourceType)]?.has(r.sourceId)) broken('businessTripLinks', i, 'sourceId'); });
  rows.salesOffers.forEach((r, i) => { if (r.sourceOfferId != null && !offerIds.has(r.sourceOfferId as number)) broken('salesOffers', i, 'sourceOfferId'); if (r.saleId != null && !saleIds.has(r.saleId as number)) broken('salesOffers', i, 'saleId'); });
  for (const key of ['salesOfferItems', 'salesOfferDeliveries']) rows[key].forEach((r, i) => { if (!offerIds.has(r.offerId as number)) broken(key, i, 'offerId'); });
  rows.taxCodeReviews.forEach((r, i) => { if ((r.kind === 'SALE' ? saleIds : r.kind === 'PURCHASE' ? purchaseIds : new Set()).has(r.docId as number) === false) broken('taxCodeReviews', i, 'docId'); });
  rows.recurringInvoices.forEach((r, i) => { if (!clientIds.has(r.clientId as number)) broken('recurringInvoices', i, 'clientId'); });
  rows.recurringRuns.forEach((r, i) => { if (!recurringIds.has(r.recurringId as number) || !saleIds.has(r.saleId as number)) broken('recurringRuns', i, 'saleId'); });
  for (const key of ['sales', 'purchases', 'generalEntries', 'salesOffers']) {
    const dangling = rows[key].filter(r => r.clientId != null && !clientIds.has(r.clientId as number)).length;
    if (dangling) warnings.push(problem('clientDropped', `${key}: ${dangling} nuorodų į paketo neįtrauktus kontrahentus bus išvalyta (dokumento rekvizitai išsaugomi)`, { table: key, count: dangling }));
  }
  if (problems.length) return result({ companyName: newName });

  const counts: Record<string, number> = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length]));
  let companyId = 0, accountsAdded = 0;
  const writtenFiles: string[] = [];
  try {
    db.transaction(() => {
      const auditStart = (db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM AccountingAudit').get() as { id: number }).id;
      // Older data may contain repeated document numbers (they stay visible, they were never blocked). The guard on the NEW company is
      // lifted for this import only and restored in the same transaction, so the copy matches the source and later entries are checked again.
      const guards = ['number_Sale_INSERT', 'number_Purchase_INSERT'].map(name => db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name) as { name: string; sql: string } | undefined).filter((g): g is { name: string; sql: string } => Boolean(g));
      for (const guard of guards) db.exec('DROP TRIGGER ' + guard.name);
      const repeated = (list: Row[]) => list.length - new Set(list.filter(r => r.docType !== 'KS' || true).map(r => [r.series ?? '', r.number].join('|'))).size;
      const repeatedNumbers = repeated(rows.sales) + repeated(rows.purchases);
      if (repeatedNumbers > 0) warnings.push(problem('duplicateNumbers', `Pakete kartojasi dokumentų numeriai (${repeatedNumbers}): jie perkelti nepakeisti`, { count: repeatedNumbers }));
      const statements = new Map<string, Database.Statement>();
      const insert = (table: string, values: Row) => {
        const cols = Object.keys(values).sort();
        const sql = `INSERT INTO ${table}(${cols.map(c => '"' + c + '"').join(',')}) VALUES(${cols.map(() => '?').join(',')})`;
        let statement = statements.get(sql);
        if (!statement) { statement = db.prepare(sql); statements.set(sql, statement); }
        return Number(statement.run(...cols.map(c => values[c] as never)).lastInsertRowid);
      };
      const pick = (row: Row, skip: string[] = []) => Object.fromEntries(Object.entries(row).filter(([k]) => !skip.includes(k)));
      const { id: _sourceId, ...companyRow } = company; void _sourceId;
      companyId = insert('Company', { ...companyRow, name: newName, isDefault: 0 });
      for (const r of rows.taxPeriods) insert('CompanyTaxPeriod', { ...r, companyId });
      for (const r of rows.obligations) insert('CompanyObligation', { ...r, companyId });
      for (const r of rows.obligationsDone) insert('ObligationDone', { ...r, companyId });
      for (const r of rows.obligationSubmissions) insert('ObligationSubmission', { ...r, companyId });
      // The chart of accounts is shared by all companies: only codes that do not exist yet are added; names are never changed.
      const addAccount = db.prepare('INSERT OR IGNORE INTO ChartOfAccount(code,name) VALUES(?,?)');
      for (const r of rows.chartOfAccounts) accountsAdded += addAccount.run(r.code, r.name).changes;

      const map = { client: new Map<unknown, number>(), sale: new Map<unknown, number>(), purchase: new Map<unknown, number>(), bank: new Map<unknown, number>(), payroll: new Map<unknown, number>(), allocation: new Map<unknown, number>(), settlement: new Map<unknown, number>(), recurring: new Map<unknown, number>(), saleItem: new Map<unknown, number>(), purchaseItem: new Map<unknown, number>(), payrollEmployee: new Map<unknown, number>(), employee: new Map<unknown, number>(), run: new Map<unknown, number>(), runLine: new Map<unknown, number>(), entry: new Map<unknown, number>(), stock: new Map<unknown, number>(), movement: new Map<unknown, number>(), asset: new Map<unknown, number>(), assetPosting: new Map<unknown, number>() };
      const client = (id: unknown) => (id == null ? null : map.client.get(id) ?? null);
      // externalId is unique across the whole database (ids of the legacy source system), so the copy does not keep it.
      for (const r of rows.clients) map.client.set(r.id, insert('Client', { ...pick(r, ['id']), externalId: null, companyId }));
      for (const r of rows.stockItems) map.stock.set(r.id, insert('StockItem', { ...pick(r, ['id']), externalId: null, companyId }));
      const isCredit = (r: Row) => r.docType === 'KS';
      // Originals first, then debit notes (they raise the payment cap of their original, so they precede the payments).
      for (const r of rows.sales.filter(r => !isCredit(r) && r.originalSaleId == null)) map.sale.set(r.id, insert('Sale', { ...pick(r, ['id']), externalId: null, clientId: client(r.clientId), companyId }));
      for (const r of rows.sales.filter(r => !isCredit(r) && r.originalSaleId != null)) map.sale.set(r.id, insert('Sale', { ...pick(r, ['id']), externalId: null, clientId: client(r.clientId), originalSaleId: map.sale.get(r.originalSaleId), companyId }));
      for (const r of rows.purchases.filter(r => !isCredit(r))) map.purchase.set(r.id, insert('Purchase', { ...pick(r, ['id']), externalId: null, clientId: client(r.clientId), companyId }));
      for (const r of rows.bankTransactions) map.bank.set(r.id, insert('BankTransaction', { ...pick(r, ['id']), externalId: null, companyId }));
      for (const r of rows.payrolls) map.payroll.set(r.id, insert('Payroll', { ...pick(r, ['id']), externalId: null, companyId }));
      for (const r of rows.payrollEmployees) map.payrollEmployee.set(r.id, insert('PayrollEmployee', { ...pick(r, ['id']), payrollId: map.payroll.get(r.payrollId) }));
      for (const r of rows.payrollDetails) insert('PayrollDetail', { ...pick(r, ['id']), payrollId: map.payroll.get(r.payrollId) });
      for (const key of ['hrPositions', 'payrollCodes', 'workShifts'] as const) for (const r of rows[key]) insert(TABLES[key].table, { ...r, companyId });
      // Payroll runs: users are not in the package, so verifiedBy/createdBy/actorId are cleared; lines are inserted while the run is
      // still unlocked by the POSTED triggers (they only guard updates and deletes). Log rows of deleted runs/lines keep a null link.
      for (const r of rows.employees) map.employee.set(r.id, insert('Employee', { ...pick(r, ['id']), companyId, clientId: r.clientId == null ? null : client(r.clientId) }));
      for (const r of rows.mailSignature) insert('CompanyMailSignature', { ...r, companyId });
      const mailTemplateIds = new Map<unknown, number>();
      for (const r of rows.mailTemplates) mailTemplateIds.set(r.id, insert('MailTemplate', { ...pick(r, ['id']), companyId }));
      for (const r of rows.mailMessages) insert('MailMessage', { ...r, companyId, templateId: r.templateId == null ? null : mailTemplateIds.get(r.templateId) ?? null, clientId: r.clientId == null ? null : client(r.clientId), actorId: null });
      for (const r of rows.bankRules) insert('BankRule', { ...r, companyId });
      if (rows.bankRules.length) db.prepare('INSERT OR IGNORE INTO BankRuleSeed(companyId) VALUES(?)').run(companyId); // keep the owner's list, do not add the standard one
      for (const r of rows.automationSettings) insert('AutomationSettings', { ...r, companyId, reminderTemplateId: r.reminderTemplateId == null ? null : mailTemplateIds.get(r.reminderTemplateId) ?? null });
      for (const r of rows.employeeLeaves) insert('EmployeeLeave', { ...r, companyId, employeeId: map.employee.get(r.employeeId) });
      for (const r of rows.payrollRuns) map.run.set(r.id, insert('PayrollRun', { ...pick(r, ['id']), companyId, payrollId: r.payrollId == null ? null : map.payroll.get(r.payrollId), verifiedBy: null, createdBy: null }));
      for (const r of rows.payrollRunLines) map.runLine.set(r.id, insert('PayrollRunLine', { ...pick(r, ['id']), companyId, runId: map.run.get(r.runId), employeeId: map.employee.get(r.employeeId) }));
      for (const r of rows.payrollLogs) insert('PayrollLog', { ...pick(r, ['id']), companyId, runId: r.runId == null ? null : map.run.get(r.runId) ?? null, lineId: r.lineId == null ? null : map.runLine.get(r.lineId) ?? null, actorId: null });
      // Payments are restored before credit notes: the database caps payments by the balance (total + credit notes), and a credit
      // note issued after a payment (an overpayment) would otherwise make a historically valid payment look too large.
      for (const r of rows.paymentAllocations) map.allocation.set(r.id, insert('PaymentAllocation', { ...pick(r, ['id']), companyId, bankTransactionId: map.bank.get(r.bankTransactionId), saleId: r.saleId == null ? null : map.sale.get(r.saleId), purchaseId: r.purchaseId == null ? null : map.purchase.get(r.purchaseId) }));
      for (const r of rows.manualSettlements) map.settlement.set(r.id, insert('ManualSettlement', { ...pick(r, ['id']), companyId, saleId: r.saleId == null ? null : map.sale.get(r.saleId), purchaseId: r.purchaseId == null ? null : map.purchase.get(r.purchaseId) }));
      for (const r of rows.sales.filter(isCredit)) map.sale.set(r.id, insert('Sale', { ...pick(r, ['id']), externalId: null, clientId: client(r.clientId), originalSaleId: r.originalSaleId == null ? null : map.sale.get(r.originalSaleId), companyId }));
      for (const r of rows.purchases.filter(isCredit)) map.purchase.set(r.id, insert('Purchase', { ...pick(r, ['id']), externalId: null, clientId: client(r.clientId), originalPurchaseId: r.originalPurchaseId == null ? null : map.purchase.get(r.originalPurchaseId), companyId }));
      for (const r of rows.saleItems) map.saleItem.set(r.id, insert('SaleItem', { ...pick(r, ['id']), saleId: map.sale.get(r.saleId) }));
      // Originals: rows are restored under the NEW company id (the files live in <companyId>/<year>/<sha256>.<ext>); the bytes are written
      // after the rows, only on a real import, and a file that is already stored is verified, never overwritten.
      const companyRoot = path.resolve(documentsRootFor(db.name));
      let documentsWithoutFile = 0;
      for (const r of rows.purchaseDocuments) {
        const storagePath = String(r.storagePath).replace(/^\d+\//, `${companyId}/`);
        insert('PurchaseDocument', { ...r, companyId, storagePath, purchaseId: r.purchaseId == null ? null : map.purchase.get(r.purchaseId) ?? null, confirmedBy: null });
        const bytes = documentFiles.get(String(r.sha256));
        if (!bytes) { documentsWithoutFile++; continue; }
        if (!options.commit) continue;
        const visual = typeof r.visualSha256 === 'string' ? documentFiles.get(r.visualSha256) : undefined;
        for (const [rel, content] of [[storagePath, bytes], ...(visual ? [ [visualPath(storagePath, String(r.visualSha256)), visual]] : [])] as [string, Buffer][]) {
          const full = path.resolve(companyRoot, rel);
          if (!full.startsWith(companyRoot + path.sep)) throw new Error('DOCUMENT_PATH');
          fs.mkdirSync(path.dirname(full), { recursive: true });
          try { fs.writeFileSync(full, content, { flag: 'wx' }); writtenFiles.push(full); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
          remotePut(rel, content);
        }
      }
      if (documentsWithoutFile) warnings.push(problem('documentFilesMissing', `${documentsWithoutFile} dokumentų originalų failų pakete nėra: įrašai perkelti be failų`, { count: documentsWithoutFile }));
      for (const r of rows.purchaseItems) map.purchaseItem.set(r.id, insert('PurchaseItem', { ...pick(r, ['id']), purchaseId: map.purchase.get(r.purchaseId) }));
      // Inventory goes in after the documents: posted documents are locked against new lines once their movements exist. Users are not
      // part of the package, so the actor columns are cleared. The ledger rows posted by the triggers are replaced with the source journal below.
      for (const r of rows.inventorySettings) insert('InventorySettings', { ...r, companyId, updatedBy: null });
      for (const r of rows.inventoryMovements) {
        const doc = r.sourceType === 'SALE' ? map.sale : r.sourceType === 'PURCHASE' ? map.purchase : null, line = r.sourceType === 'SALE' ? map.saleItem : r.sourceType === 'PURCHASE' ? map.purchaseItem : null;
        map.movement.set(r.id, insert('InventoryMovement', { ...pick(r, ['id']), companyId, stockItemId: map.stock.get(r.stockItemId), sourceId: r.sourceId == null || !doc ? null : doc.get(r.sourceId) ?? null, sourceLineId: r.sourceLineId == null || !line ? null : line.get(r.sourceLineId) ?? null, actorId: null }));
      }
      for (const r of rows.inventoryLayers) insert('InventoryLayer', { ...pick(r, ['id']), companyId, stockItemId: map.stock.get(r.stockItemId), movementId: map.movement.get(r.movementId) });
      for (const r of rows.fixedAssetSettings) insert('FixedAssetSettings', { ...r, companyId, updatedBy: null });
      for (const r of rows.fixedAssets) map.asset.set(r.id, insert('FixedAsset', { ...pick(r, ['id']), companyId, updatedBy: null }));
      for (const r of rows.fixedAssetPostings) map.assetPosting.set(r.id, insert('FixedAssetPosting', { ...pick(r, ['id']), companyId, assetId: map.asset.get(r.assetId), actorId: null }));
      for (const r of rows.fixedAssetChanges) insert('FixedAssetChange', { ...pick(r, ['id']), companyId, assetId: map.asset.get(r.assetId), actorId: null });
      for (const r of rows.taxLineCodes) insert('TaxLineCode', { ...r, companyId, itemId: (r.kind === 'SALE' ? map.saleItem : map.purchaseItem).get(r.itemId) });
      for (const r of rows.taxCodeReviews) insert('TaxCodeReview', { ...r, companyId, docId: (r.kind === 'SALE' ? map.sale : map.purchase).get(r.docId) });
      for (const r of rows.recurringInvoices) map.recurring.set(r.id, insert('RecurringInvoice', { ...pick(r, ['id']), clientId: map.client.get(r.clientId), companyId }));
      for (const r of rows.recurringRuns) insert('RecurringRun', { ...r, recurringId: map.recurring.get(r.recurringId), saleId: map.sale.get(r.saleId) });
      for (const r of rows.purchaseForeignAmounts) insert('PurchaseForeignAmount', { ...r, companyId, purchaseId: map.purchase.get(r.purchaseId) });
      for (const r of rows.annualStatements) insert('AnnualStatement', { ...r, companyId });
      for (const r of rows.sodraSettings) insert('SodraSettings', { ...r, companyId });
      for (const r of rows.employeeSodra) insert('EmployeeSodra', { ...r, companyId, employeeId: map.employee.get(r.employeeId) });
      const vehicleMap = new Map<unknown, number>();
      for (const r of rows.vehicles) vehicleMap.set(r.id, insert('Vehicle', { ...pick(r, ['id']), companyId }));
      for (const key of ['vehicleNorms', 'vehicleTrips', 'vehicleTanks'] as const) for (const r of rows[key]) insert(TABLES[key].table, { ...r, companyId, vehicleId: vehicleMap.get(r.vehicleId) });
      for (const r of rows.vehicleFuel) insert('VehicleFuel', { ...r, companyId, vehicleId: vehicleMap.get(r.vehicleId), purchaseId: r.purchaseId == null ? null : map.purchase.get(r.purchaseId) });
      for (const r of rows.viesChecks) insert('ViesCheck', { ...r, companyId });
      for (const r of rows.employeeVacations) insert('EmployeeVacation', { ...r, companyId, employeeId: map.employee.get(r.employeeId) });
      const tripMap = new Map<unknown, number>(), offerMap = new Map<unknown, number>(), objectMap = new Map<unknown, number>();
      for (const r of rows.businessTrips) tripMap.set(r.id, insert('BusinessTrip', { ...pick(r, ['id']), companyId, employeeId: r.employeeId == null ? null : map.employee.get(r.employeeId) }));
      for (const r of rows.businessTripLinks) insert('BusinessTripLink', { ...r, companyId, tripId: tripMap.get(r.tripId), sourceId: (r.sourceType === 'BANK' ? map.bank : map.purchase).get(r.sourceId) });
      for (const r of rows.salesOffers) offerMap.set(r.id, insert('SalesOffer', { ...pick(r, ['id']), companyId, clientId: client(r.clientId), saleId: r.saleId == null ? null : map.sale.get(r.saleId), sourceOfferId: null }));
      for (const r of rows.salesOffers) if (r.sourceOfferId != null) db.prepare('UPDATE SalesOffer SET sourceOfferId=? WHERE id=?').run(offerMap.get(r.sourceOfferId), offerMap.get(r.id));
      for (const r of rows.salesOfferItems) insert('SalesOfferItem', { ...r, offerId: offerMap.get(r.offerId) });
      for (const r of rows.salesOfferDeliveries) insert('SalesOfferDelivery', { ...r, companyId, offerId: offerMap.get(r.offerId) });
      let skippedLogs = 0;
      for (const [key, table] of [['invoiceDeliveries', 'InvoiceDelivery'], ['reminderLogs', 'ReminderLog']] as const) for (const r of rows[key]) {
        // Logs outlive deleted invoices; a log of an invoice that is not in the package cannot point at anything in the copy.
        if (!map.sale.has(r.saleId)) { skippedLogs++; continue; }
        insert(table, { ...r, saleId: map.sale.get(r.saleId), companyId });
      }
      if (skippedLogs) warnings.push(problem('logsSkipped', `${skippedLogs} siuntimo žurnalo įrašų priklauso ištrintoms sąskaitoms ir neperkelti`, { count: skippedLogs }));

      // Journal: the triggers have just posted every document by today's rules. The source journal is restored instead, row for
      // row, so historical postings (manual entries, legacy imports, rows posted under older rules) are identical in the copy.
      const sourceMap: Record<string, Map<unknown, number>> = { SALE: map.sale, PURCHASE: map.purchase, BANK: map.bank, BANK_REMAINDER: map.bank, FX_REVAL: map.purchase, PAYROLL: map.payroll, SETTLEMENT: map.settlement, INVENTORY: map.movement, FIXED_ASSET: map.assetPosting };
      const key = (r: Row) => [r.sourceType, r.sourceId, r.debitAccount, r.creditAccount, Math.round(Number(r.amount) * 100)].join('|');
      const generated = (db.prepare("SELECT sourceType,sourceId,debitAccount,creditAccount,amount FROM GeneralEntry WHERE companyId=? AND sourceType IN ('SALE','PURCHASE','BANK','PAYROLL')").all(companyId) as Row[]).map(key).sort();
      db.prepare('DELETE FROM GeneralEntry WHERE companyId=?').run(companyId);
      let unlinked = 0;
      const restored: Row[] = [];
      for (const r of rows.generalEntries) {
        let sourceId: number | null = null;
        if (r.sourceId != null) {
          const target = sourceMap[String(r.sourceType)]?.get(r.sourceId);
          if (target === undefined) unlinked++; else sourceId = target;
        }
        // The entry of a business trip is found by its document number, which carries the trip id.
        const trip = r.sourceType === TRIP_SOURCE ? [...tripMap].find(([old]) => tripDoc(Number(old)) === r.docNumber) : undefined;
        const row = { ...pick(r, ['id']), companyId, clientId: client(r.clientId), sourceId, ...(trip ? { docNumber: tripDoc(trip[1]) } : {}) };
        map.entry.set(r.id, insert('GeneralEntry', row));
        restored.push(row);
      }
      if (unlinked) warnings.push(problem('entriesUnlinked', `${unlinked} įrašų rodė į paketo neįtrauktus dokumentus; nuoroda išvalyta, sumos išsaugotos`, { count: unlinked }));
      const expected = restored.filter(r => ['SALE', 'PURCHASE', 'BANK', 'PAYROLL'].includes(String(r.sourceType))).map(key).sort();
      if (generated.join('\n') !== expected.join('\n')) warnings.push(problem('ledgerDiffers', 'Dalis šaltinio įrašų skiriasi nuo to, ką sudarytų dabartinės taisyklės; įrašai perkelti nepakeisti'));
      const totals = (sql: string, ...args: unknown[]) => db.prepare(sql).get(...args) as { n: number; c: number };
      const copy = totals('SELECT COUNT(*) AS n,COALESCE(SUM(ROUND(amount*100)),0) AS c FROM GeneralEntry WHERE companyId=?', companyId);
      // Assignments last: a manual entry is known only after the journal is restored.
      for (const r of rows.costObjects) objectMap.set(r.id, insert('CostObject', { ...pick(r, ['id']), companyId }));
      const assigned: Record<string, Map<unknown, number>> = { SALE: map.sale, PURCHASE: map.purchase, BANK: map.bank, ENTRY: map.entry };
      for (const r of rows.costAssignments) insert('CostAssignment', { companyId, sourceType: r.sourceType, sourceId: assigned[String(r.sourceType)].get(r.sourceId), costObjectId: objectMap.get(r.costObjectId) });
      for (const r of rows.documentComments) insert('DocumentComment', { ...r, companyId, sourceId: assigned[String(r.sourceType)].get(r.sourceId) });
      const cashSources: Record<string, Map<unknown, number>> = { SETTLEMENT: map.settlement, BANK: map.bank, ENTRY: map.entry };
      for (const r of rows.cashOrders) {
        const [kind, id] = String(r.source).split(':');
        insert('CashOrder', { ...r, companyId, source: `${kind}:${cashSources[kind]?.get(Number(id)) ?? 0}` }); // 0 = a cancelled order, its movement is gone
      }
      const sourceCents = rows.generalEntries.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);
      if (copy.n !== rows.generalEntries.length || copy.c !== sourceCents) throw new Error('LEDGER_MISMATCH');

      // History: the rows written by the triggers during this import are replaced by the source history (ids remapped where the
      // record exists in the copy) and one IMPORT record. JSON snapshots keep the source ids as they were.
      db.prepare('DELETE FROM AccountingAudit WHERE companyId=? AND id>?').run(companyId, auditStart);
      const auditMap: Record<string, Map<unknown, number>> = { Sale: map.sale, Purchase: map.purchase, BankTransaction: map.bank, Payroll: map.payroll, GeneralEntry: map.entry, SaleItem: map.saleItem, PurchaseItem: map.purchaseItem, PayrollEmployee: map.payrollEmployee, PaymentAllocation: map.allocation, ManualSettlement: map.settlement, InventoryMovement: map.movement, FixedAsset: map.asset, FixedAssetPosting: map.assetPosting, SaleTaxCode: map.saleItem, PurchaseTaxCode: map.purchaseItem, SaleTaxCodeReview: map.sale, PurchaseTaxCodeReview: map.purchase };
      for (const r of rows.auditHistory) insert('AccountingAudit', { ...pick(r, ['id']), companyId, recordId: r.entity === 'AccountingLock' || r.entity === 'InventorySettings' || r.entity === 'ApprovalRoute' ? companyId : auditMap[String(r.entity)]?.get(r.recordId) ?? r.recordId, actorId: null });
      if (lock) db.prepare('INSERT INTO AccountingLock(companyId,lockedThrough,reason) VALUES(?,?,?)').run(companyId, lock.lockedThrough, lock.reason);
      db.prepare("INSERT INTO AccountingAudit(companyId,entity,recordId,action,beforeJson,afterJson,actorId) VALUES(?,'Company',?,'IMPORT',NULL,?,?)")
        .run(companyId, companyId, JSON.stringify({ sourceCompanyId: company.id, sourceName: company.name, exportedAt: String(pkg.exportedAt).slice(0, 40), appVersion: String(pkg.appVersion).slice(0, 40), checksum: String(pkg.checksum).slice(0, 64), counts }), options.actorId ?? null);
      for (const guard of guards) db.exec(guard.sql);
      if (!options.commit) throw new Rollback();
    }).immediate();
  } catch (error) {
    // A failed import leaves no orphan originals behind.
    for (const file of writtenFiles) fs.rmSync(file, { force: true });
    if (!(error instanceof Rollback)) {
      problems.push(problem('database', 'Duomenų bazė atmetė importą: ' + (error instanceof Error ? error.message : String(error)), { detail: error instanceof Error ? error.message : String(error) }));
      return result({ companyName: newName, counts });
    }
    return result({ companyName: newName, counts, accountsAdded });
  }
  return result({ committed: true, companyId, companyName: newName, counts, accountsAdded });
}
