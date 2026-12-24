import type { computeBalance, computePnl, StatementGroup } from './financial-statements-calc';

type T = (key: string, params?: Record<string, string | number>) => string;
export interface StatementRow extends Record<string, unknown> { no: string; item: string; account: string; amount: number; bold?: boolean }
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const line = (no: string, item: string, amount: number, bold = false): StatementRow => ({ no, item, account: '', amount: r2(amount), bold });
const accounts = (g: StatementGroup, sign = 1): StatementRow[] => [...g.list].sort((a, b) => a.code.localeCompare(b.code)).map(a => ({ no: '', item: `    ${a.name}`, account: a.code, amount: r2(sign * a.amount) }));

/** The income statement as on the page, with every account under its line. Expenses are negative, so the lines add up. */
export function pnlRows(d: ReturnType<typeof computePnl>, t: T): StatementRow[] {
  const s = (key: string) => t(`statements.${key}`);
  const group = (key: string, g: StatementGroup) => g.list.length ? [line('', `  ${s(key)}`, -g.sum), ...accounts(g, -1)] : [];
  return [
    line('I.', s('pnlRevenue'), d.salesRevenue.sum), ...accounts(d.salesRevenue),
    ...(d.otherRevenue.list.length ? [line('', s('pnlOtherIncome'), d.otherRevenue.sum), ...accounts(d.otherRevenue)] : []),
    line('II.', s('pnlCogs'), -d.cogs.sum), ...accounts(d.cogs, -1),
    line('III.', s('pnlGross'), d.grossProfit, true),
    line('IV.', s('pnlOpex'), -d.totalOperatingExpenses),
    ...group('pnlAdmin', d.adminExpenses), ...group('pnlPayroll', d.payrollExpenses), ...group('pnlSelling', d.sellingExpenses), ...group('pnlOtherExpenses', d.otherExpenses),
    line('V.', s('pnlOperating'), d.operatingProfit, true),
    line('VI.', s('pnlFinancial'), d.finResult), ...accounts(d.finIncome), ...accounts(d.finExpense, -1),
    line('VII.', s('pnlBeforeTax'), d.profitBeforeTax, true),
    line('VIII.', d.taxPosted ? s('pnlTaxPosted') : t('statements.pnlTax', { rate: String(+(d.taxRate * 100).toFixed(2)) }), -d.estimatedTax),
    line('IX.', s('pnlNet'), d.netProfit, true),
  ];
}
/** The balance sheet as on the page, with every account; accounts without a line of their own stand right under the total of their class. */
export function balanceRows(d: ReturnType<typeof computeBalance>, t: T): StatementRow[] {
  const s = (key: string) => t(`statements.${key}`);
  const part = (key: string, g: StatementGroup) => [line('', `  ${s(key)}`, g.sum), ...accounts(g)];
  return [
    line('A.', s('bsNonCurrent'), d.nonCurrentAssets.sum), ...accounts(d.nonCurrentAssets),
    line('B.', s('bsCurrent'), d.totalCurrentAssets), ...accounts(d.otherCurrent), ...part('bsInventory', d.inventory), ...part('bsReceivables', d.receivables), ...part('bsCash', d.cash),
    line('', s('bsTotalAssets'), d.totalAssets, true),
    line('C.', s('bsEquity'), d.totalEquity), ...part('bsCapital', d.paidCapital), ...part('bsReserves', d.reserves),
    line('', `  ${s('bsRetained')}`, d.retainedEarningsPrev.sum + d.cumulativeNetProfit), ...accounts(d.retainedEarningsPrev),
    ...(Math.abs(d.cumulativeNetProfit) >= 0.005 ? [line('', `    ${s('excelOpenResult')}`, d.cumulativeNetProfit)] : []),
    line('D.', s('bsLiabilities'), d.totalLiabilities), ...accounts(d.longTermLiabilities), ...accounts(d.otherShortTerm), ...part('bsPayables', d.tradePayables), ...part('bsPayroll', d.payrollLiabilities), ...part('bsTaxes', d.taxLiabilities),
    ...(d.unclassified.list.length ? part('bsUnclassified', d.unclassified) : []),
    line('', s('bsTotalEL'), d.totalEquityAndLiabilities, true),
  ];
}
