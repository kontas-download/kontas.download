// The official annual statement forms, the accounts behind their lines and the arithmetic. No database here: the page uses it too.
// MB38  – small partnerships and unlimited liability entities that chose standard 38 VAS: annexes 1 and 2 of the standard;
// MICRO – very small companies using the exemption of art. 8(2) of the reporting law: the short balance sheet and the income statement.
export type FormSet = 'MB38' | 'MICRO';
export type Precision = 'EUR' | 'CENT';
export const FORM_SETS: FormSet[] = ['MB38', 'MICRO'];

export interface FormLine { id: string; no: string; label: { lt: string; ru: string; en: string }; sum?: string[]; heading?: boolean }
const row = (id: string, no: string, lt: string, ru: string, en: string, sum?: string[]): FormLine => ({ id, no, label: { lt, ru, en }, ...(sum ? { sum } : {}) });
const head = (id: string, lt: string, ru: string, en: string): FormLine => ({ id, no: '', label: { lt, ru, en }, heading: true });

const ASSETS = head('HA', 'TURTAS', 'АКТИВЫ', 'ASSETS');
const EQUITY = head('HE', 'NUOSAVAS KAPITALAS IR ĮSIPAREIGOJIMAI', 'СОБСТВЕННЫЙ КАПИТАЛ И ОБЯЗАТЕЛЬСТВА', 'EQUITY AND LIABILITIES');
const totalAssets = (sum: string[]) => row('TA', '', 'TURTO IŠ VISO', 'ИТОГО АКТИВЫ', 'TOTAL ASSETS', sum);
const totalEquity = (sum: string[]) => row('TE', '', 'NUOSAVO KAPITALO IR ĮSIPAREIGOJIMŲ IŠ VISO', 'ИТОГО КАПИТАЛ И ОБЯЗАТЕЛЬСТВА', 'TOTAL EQUITY AND LIABILITIES', sum);

// The titles and the order of the lines are those of the forms: they may not be changed, left out or added to (38 VAS, p. 24).
export const BALANCE: Record<FormSet, FormLine[]> = {
  MB38: [
    ASSETS,
    row('A', 'A.', 'ILGALAIKIS TURTAS', 'ДОЛГОСРОЧНЫЕ АКТИВЫ', 'NON-CURRENT ASSETS', ['A1', 'A2', 'A3', 'A4']),
    row('A1', '1.', 'Nematerialusis turtas', 'Нематериальные активы', 'Intangible assets'),
    row('A2', '2.', 'Materialusis turtas', 'Материальные активы', 'Tangible assets'),
    row('A3', '3.', 'Finansinis turtas', 'Финансовые активы', 'Financial assets'),
    row('A4', '4.', 'Kitas ilgalaikis turtas', 'Прочие долгосрочные активы', 'Other non-current assets'),
    row('B', 'B.', 'TRUMPALAIKIS TURTAS', 'КРАТКОСРОЧНЫЕ АКТИВЫ', 'CURRENT ASSETS', ['B1', 'B2', 'B3', 'B4']),
    row('B1', '1.', 'Atsargos, sumokėti avansai ir vykdomi darbai', 'Запасы, выданные авансы и выполняемые работы', 'Inventories, prepayments and work in progress'),
    row('B2', '2.', 'Per vienus metus gautinos sumos', 'Суммы к получению в течение года', 'Amounts receivable within one year'),
    row('B3', '3.', 'Kitas trumpalaikis turtas', 'Прочие краткосрочные активы', 'Other current assets'),
    row('B4', '4.', 'Pinigai', 'Денежные средства', 'Cash'),
    totalAssets(['A', 'B']),
    EQUITY,
    row('C', 'C.', 'NUOSAVAS KAPITALAS', 'СОБСТВЕННЫЙ КАПИТАЛ', 'EQUITY', ['C1', 'C2']),
    row('C1', '1.', 'Savininkų įnašai', 'Взносы собственников', "Owners' contributions"),
    row('C2', '2.', 'Nepaskirstytasis pelnas (nuostoliai)', 'Нераспределённая прибыль (убытки)', 'Retained earnings (losses)'),
    row('D', 'D.', 'DOTACIJOS, SUBSIDIJOS', 'ДОТАЦИИ, СУБСИДИИ', 'GRANTS, SUBSIDIES'),
    row('E', 'E.', 'ĮSIPAREIGOJIMAI', 'ОБЯЗАТЕЛЬСТВА', 'LIABILITIES', ['E1', 'E2']),
    row('E1', '1.', 'Ilgalaikiai įsipareigojimai', 'Долгосрочные обязательства', 'Non-current liabilities'),
    row('E2', '2.', 'Trumpalaikiai įsipareigojimai', 'Краткосрочные обязательства', 'Current liabilities'),
    totalEquity(['C', 'D', 'E']),
  ],
  MICRO: [
    ASSETS,
    row('A', 'A.', 'ILGALAIKIS TURTAS', 'ДОЛГОСРОЧНЫЕ АКТИВЫ', 'NON-CURRENT ASSETS', ['A1', 'A2']),
    row('A1', '1.', 'Materialusis turtas', 'Материальные активы', 'Tangible assets'),
    row('A2', '2.', 'Kitas ilgalaikis turtas', 'Прочие долгосрочные активы', 'Other non-current assets'),
    row('B', 'B.', 'TRUMPALAIKIS TURTAS', 'КРАТКОСРОЧНЫЕ АКТИВЫ', 'CURRENT ASSETS', ['B1', 'B2']),
    row('B1', '1.', 'Atsargos', 'Запасы', 'Inventories'),
    row('B2', '2.', 'Kitas trumpalaikis turtas', 'Прочие краткосрочные активы', 'Other current assets'),
    row('C', 'C.', 'ATEINANČIŲ LAIKOTARPIŲ SĄNAUDOS IR SUKAUPTOS PAJAMOS', 'РАСХОДЫ БУДУЩИХ ПЕРИОДОВ И НАЧИСЛЕННЫЕ ДОХОДЫ', 'DEFERRED EXPENSES AND ACCRUED INCOME'),
    totalAssets(['A', 'B', 'C']),
    EQUITY,
    row('D', 'D.', 'NUOSAVAS KAPITALAS', 'СОБСТВЕННЫЙ КАПИТАЛ', 'EQUITY'),
    row('E', 'E.', 'DOTACIJOS, SUBSIDIJOS', 'ДОТАЦИИ, СУБСИДИИ', 'GRANTS, SUBSIDIES'),
    row('F', 'F.', 'ATIDĖJINIAI', 'РЕЗЕРВЫ ПРЕДСТОЯЩИХ РАСХОДОВ', 'PROVISIONS'),
    row('G', 'G.', 'MOKĖTINOS SUMOS IR KITI ĮSIPAREIGOJIMAI', 'СУММЫ К УПЛАТЕ И ДРУГИЕ ОБЯЗАТЕЛЬСТВА', 'AMOUNTS PAYABLE AND OTHER LIABILITIES', ['G1', 'G2']),
    row('G1', '1.', 'Po vienų metų mokėtinos sumos ir kiti ilgalaikiai įsipareigojimai', 'Суммы к уплате после одного года и другие долгосрочные обязательства', 'Amounts payable after one year and other non-current liabilities'),
    row('G2', '2.', 'Per vienus metus mokėtinos sumos ir kiti trumpalaikiai įsipareigojimai', 'Суммы к уплате в течение года и другие краткосрочные обязательства', 'Amounts payable within one year and other current liabilities'),
    row('H', 'H.', 'SUKAUPTOS SĄNAUDOS IR ATEINANČIŲ LAIKOTARPIŲ PAJAMOS', 'НАЧИСЛЕННЫЕ РАСХОДЫ И ДОХОДЫ БУДУЩИХ ПЕРИОДОВ', 'ACCRUED EXPENSES AND DEFERRED INCOME'),
    totalEquity(['D', 'E', 'F', 'G', 'H']),
  ],
};
export const INCOME: Record<FormSet, FormLine[]> = {
  MB38: [
    row('P1', '1.', 'Pardavimo pajamos', 'Выручка от продаж', 'Sales revenue'),
    row('P2', '2.', 'Pardavimo savikaina', 'Себестоимость продаж', 'Cost of sales'),
    row('P3', '3.', 'Bendrasis pelnas (nuostoliai)', 'Валовая прибыль (убыток)', 'Gross profit (loss)', ['P1', 'P2']),
    row('P4', '4.', 'Veiklos sąnaudos', 'Операционные расходы', 'Operating expenses'),
    row('P5', '5.', 'Tipinės veiklos pelnas (nuostoliai)', 'Прибыль (убыток) от основной деятельности', 'Profit (loss) from ordinary activities', ['P3', 'P4']),
    row('P6', '6.', 'Kita veikla', 'Прочая деятельность', 'Other activities'),
    row('P7', '7.', 'Finansinė ir investicinė veikla', 'Финансовая и инвестиционная деятельность', 'Financial and investment activities'),
    row('P8', '8.', 'Pelnas (nuostoliai) prieš apmokestinimą', 'Прибыль (убыток) до налогообложения', 'Profit (loss) before tax', ['P5', 'P6', 'P7']),
    row('P9', '9.', 'Pelno mokestis', 'Налог на прибыль', 'Corporate income tax'),
    row('NET', '10.', 'Grynasis pelnas (nuostoliai)', 'Чистая прибыль (убыток)', 'Net profit (loss)', ['P8', 'P9']),
  ],
  MICRO: [
    row('P1', '1.', 'Pardavimo pajamos', 'Выручка от продаж', 'Sales revenue'),
    row('P2', '2.', 'Pardavimo savikaina', 'Себестоимость продаж', 'Cost of sales'),
    row('P3', '3.', 'Biologinio turto tikrosios vertės pokytis', 'Изменение справедливой стоимости биологических активов', 'Change in the fair value of biological assets'),
    row('P4', '4.', 'BENDRASIS PELNAS (NUOSTOLIAI)', 'ВАЛОВАЯ ПРИБЫЛЬ (УБЫТОК)', 'GROSS PROFIT (LOSS)', ['P1', 'P2', 'P3']),
    row('P5', '5.', 'Pardavimo sąnaudos', 'Расходы на продажу', 'Selling expenses'),
    row('P6', '6.', 'Bendrosios ir administracinės sąnaudos', 'Общие и административные расходы', 'General and administrative expenses'),
    row('P7', '7.', 'Kitos veiklos rezultatai', 'Результаты прочей деятельности', 'Results of other activities'),
    row('P8', '8.', 'Investicijų į patronuojančiosios, patronuojamųjų ir asocijuotųjų įmonių akcijas pajamos', 'Доходы от инвестиций в акции материнской, дочерних и ассоциированных компаний', 'Income from investments in shares of the parent, subsidiaries and associates'),
    row('P9', '9.', 'Kitų ilgalaikių investicijų ir paskolų pajamos', 'Доходы от прочих долгосрочных инвестиций и займов', 'Income from other long-term investments and loans'),
    row('P10', '10.', 'Kitos palūkanų ir panašios pajamos', 'Прочие процентные и подобные доходы', 'Other interest and similar income'),
    row('P11', '11.', 'Finansinio turto ir trumpalaikių investicijų vertės sumažėjimas', 'Обесценение финансовых активов и краткосрочных инвестиций', 'Impairment of financial assets and short-term investments'),
    row('P12', '12.', 'Palūkanų ir kitos panašios sąnaudos', 'Процентные и подобные расходы', 'Interest and similar expenses'),
    row('P13', '13.', 'PELNAS (NUOSTOLIAI) PRIEŠ APMOKESTINIMĄ', 'ПРИБЫЛЬ (УБЫТОК) ДО НАЛОГООБЛОЖЕНИЯ', 'PROFIT (LOSS) BEFORE TAX', ['P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11', 'P12']),
    row('P14', '14.', 'Pelno mokestis', 'Налог на прибыль', 'Corporate income tax'),
    row('NET', '15.', 'GRYNASIS PELNAS (NUOSTOLIAI)', 'ЧИСТАЯ ПРИБЫЛЬ (УБЫТОК)', 'NET PROFIT (LOSS)', ['P13', 'P14']),
  ],
};

// Account prefix -> line; the longest matching prefix wins. '61$' is the exact account 61 (biological assets), 611x are expenses.
type Rules = Record<string, string>;
const LINES: Record<FormSet, Rules> = {
  MB38: {
    11: 'A1', 12: 'A2', 13: 'A2', 14: 'A2', 15: 'A2', 16: 'A3', 1: 'A4', 20: 'B1', 21: 'B1', 24: 'B2', 27: 'B4', 2: 'B3',
    30: 'C1', 3: 'C2', 40: 'D', 41: 'E1', 42: 'E1', 4: 'E2', 5: 'C2', 6: 'C2',
  },
  MICRO: {
    12: 'A1', 13: 'A1', 14: 'A1', 15: 'A1', 1: 'A2', 20: 'B1', 21: 'B1', 29: 'C', 2: 'B2',
    3: 'D', 40: 'E', 41: 'F', 42: 'G1', 49: 'H', 4: 'G2', 5: 'D', 6: 'D',
  },
};
const RESULT_LINES: Record<FormSet, Rules> = {
  MB38: { 50: 'P1', 51: 'P1', 5: 'P6', 55: 'P7', 56: 'P7', 58: 'P7', 60: 'P2', '61$': 'P2', 6: 'P4', 621: 'P6', 64: 'P6', 67: 'P7', 68: 'P7', 69: 'P9' },
  MICRO: { 50: 'P1', 51: 'P3', 5: 'P7', 55: 'P8', 56: 'P9', 58: 'P10', 60: 'P2', '61$': 'P3', 6: 'P6', 62: 'P5', 621: 'P7', 64: 'P7', 67: 'P11', 68: 'P12', 69: 'P14' },
};
function lookup(rules: Rules, account: string): string | null {
  if (rules[`${account}$`]) return rules[`${account}$`];
  for (let n = account.length; n > 0; n--) if (rules[account.slice(0, n)]) return rules[account.slice(0, n)];
  return null;
}

/** Lines an account may be put in: the lines of the same form that are not totals. */
export const detailLines = (formSet: FormSet, part: 'balance' | 'income') => (part === 'balance' ? BALANCE : INCOME)[formSet].filter(l => !l.sum && !l.heading);

// Amounts are whole cents, positive = debit. Balance: every account at the end of the year, classes 5 and 6 being the result not yet closed.
// Income: turnover of classes 5 and 6 in the year without closing entries.
export type Turnover = Map<string, number>;
export interface AccountLine { part: 'balance' | 'income'; account: string; key: string; line: string | null; moved: boolean; cents: number }
export interface Figures { values: Record<string, number>; accounts: AccountLine[]; difference: number }

/** Key of an account in the "move to another line" list. It holds the side, so a prepayment moved from the supplier account does not move the debt of another year. */
export const moveKey = (part: 'balance' | 'income', account: string, debitCents: number) => `${part === 'income' ? 'P' : 'B'}:${account}:${debitCents >= 0 ? 'D' : 'K'}`;

// Rounds the parts so that they add up to the rounded total (the largest remainders are rounded up).
export function roundParts(parts: Record<string, number>, precision: Precision): Record<string, number> {
  if (precision === 'CENT') return Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v / 100]));
  const total = Math.round(Object.values(parts).reduce((a, b) => a + b, 0) / 100);
  const list = Object.entries(parts).map(([k, v]) => ({ k, floor: Math.floor(v / 100), rest: v - Math.floor(v / 100) * 100 }));
  let left = total - list.reduce((a, x) => a + x.floor, 0);
  for (const x of [...list].sort((a, b) => b.rest - a.rest)) if (left > 0) { x.floor++; left--; }
  return Object.fromEntries(list.map(x => [x.k, x.floor]));
}

export function figures(formSet: FormSet, precision: Precision, balance: Turnover, income: Turnover, moves: Record<string, string> = {}): Figures {
  const accounts: AccountLine[] = [];
  const place = (part: 'balance' | 'income', rules: Rules, turnover: Turnover) => {
    const allowed = new Set(detailLines(formSet, part).map(l => l.id));
    for (const [account, cents] of [...turnover].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (!cents) continue;
      const key = moveKey(part, account, cents), chosen = moves[key], own = lookup(rules, account);
      const moved = chosen !== undefined && allowed.has(chosen) && chosen !== own;
      accounts.push({ part, account, key, line: moved ? chosen : own, moved, cents });
    }
  };
  place('balance', LINES[formSet], balance);
  place('income', RESULT_LINES[formSet], income);

  const lines = BALANCE[formSet], split = lines.findIndex(l => l.id === 'HE');
  const assets = new Set(lines.slice(0, split).map(l => l.id));
  const group = (ids: FormLine[], part: 'balance' | 'income', sign: 1 | -1) => {
    const out: Record<string, number> = Object.fromEntries(ids.filter(l => !l.sum && !l.heading).map(l => [l.id, 0]));
    for (const a of accounts) if (a.part === part && a.line && a.line in out) out[a.line] += sign * a.cents;
    return out;
  };
  const left = group(lines.filter(l => assets.has(l.id)), 'balance', 1), right = group(lines.filter(l => !assets.has(l.id)), 'balance', -1), result = group(INCOME[formSet], 'income', -1);
  const total = (parts: Record<string, number>) => Object.values(parts).reduce((a, b) => a + b, 0);
  const values: Record<string, number> = { ...roundParts(left, precision), ...roundParts(right, precision), ...roundParts(result, precision) };
  const cents = (v: number) => Math.round(v * 100);
  const sumUp = (line: FormLine, all: FormLine[]): number => {
    if (!line.sum) return cents(values[line.id] ?? 0);
    const value = line.sum.reduce((a, id) => a + sumUp(all.find(l => l.id === id)!, all), 0);
    values[line.id] = value / 100;
    return value;
  };
  for (const all of [lines, INCOME[formSet]]) for (const line of all) if (line.sum) sumUp(line, all);
  for (const k of Object.keys(values)) values[k] = values[k] || 0; // no "-0"
  return { values, accounts, difference: (total(left) - total(right)) / 100 };
}
