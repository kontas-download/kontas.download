// Entries made by the year-end closing (see year-close.ts). Statements and tax drafts leave them out, so a closed year still shows its income and expenses.
export const isClosingEntry = (sourceType: string | null | undefined) => sourceType === 'YEAR_CLOSE' || sourceType === 'YEAR_CLOSE_TRANSFER';
export const NOT_CLOSING_SQL = "COALESCE(sourceType,'') NOT IN ('YEAR_CLOSE','YEAR_CLOSE_TRANSFER')";

// Years closed by hand or in another program: income (class 5) and expenses (class 6) moved to the summary account (39) or straight to
// the result (3411, 3412, 3421, 3422). Such an entry is a closing whatever its source, so statements leave it out as well.
const isSummary = (account: string) => account.startsWith('39') || /^34[12][12]/.test(account);
const isResult = (account: string) => /^[56]/.test(account);
export const isResultTransfer = (debit: string, credit: string) => (isResult(debit) && isSummary(credit)) || (isResult(credit) && isSummary(debit));
