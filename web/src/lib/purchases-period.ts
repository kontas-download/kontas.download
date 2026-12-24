// Purchases use the shared list period (see list-period.ts); the old names stay as aliases.
import { APPROVAL_STATE } from './approvals/schema';
import { LIST_PERIODS, resolveListPeriod, dateRangeSql, type ListPeriod, type ListPeriodKey } from './list-period';
export { isIsoDate, oneYearBefore, periodQuery } from './list-period';
export const PURCHASE_PERIODS = LIST_PERIODS;
export type PurchasePeriodKey = ListPeriodKey;
export type PurchasePeriod = ListPeriod;
export const resolvePurchasePeriod = resolveListPeriod;

/** Purchase list SQL for a company within an inclusive date range (null bound = open). Dates compare on their first 10 characters. */
export function purchaseListQuery(companyId: number, from: string | null, to: string | null): { sql: string; args: (string | number)[] } {
  const range = dateRangeSql('p.purchaseDate', from, to);
  return {
    // bankPaid / bankDate: what the linked bank statement lines cover (PaymentAllocation); dueAmount includes credit notes, as for sales.
    // foreignCurrency / foreignGross: the total as printed on a document in another currency (the purchase itself is kept in EUR).
    // approvalState / commentCount: approval of the purchase and the comments on it (lib/approvals).
    sql: `SELECT p.*, ${APPROVAL_STATE} as approvalState, (SELECT COUNT(*) FROM DocumentComment dc WHERE dc.sourceType='PURCHASE' AND dc.sourceId=p.id AND dc.kind='COMMENT') as commentCount, f.currency as foreignCurrency, f.gross as foreignGross, (SELECT COUNT(*) FROM PurchaseItem WHERE purchaseId = p.id) as itemCount,
        (SELECT ROUND(SUM(a.amount), 2) FROM PaymentAllocation a WHERE a.purchaseId = p.id) as bankPaid,
        (SELECT MAX(t.date) FROM PaymentAllocation a JOIN BankTransaction t ON t.id = a.bankTransactionId WHERE a.purchaseId = p.id) as bankDate,
        ROUND(p.sumWithVat + COALESCE((SELECT SUM(c.sumWithVat) FROM Purchase c WHERE c.originalPurchaseId = p.id), 0), 2) as dueAmount
      FROM Purchase p LEFT JOIN PurchaseForeignAmount f ON f.purchaseId = p.id WHERE p.companyId = ?${range.sql} ORDER BY p.purchaseDate DESC, p.id DESC`,
    args: [companyId, ...range.args],
  };
}
