import { ffDecimal2, xmlEscape } from './ffdata';
import { todayVilnius } from './dates';

// FFData files of the Sodra notices for EDAS: SAM (version 07) with the SAM3SD annex, 1-SD (version 11) and 2-SD (version 09).
// Field lists, FormDefId, reason texts and the classifier of dismissal grounds come from the official templates and structure
// descriptions kept in docs/sodra. The registration date and number (DocDate, DocNumber) stay empty in electronic notices.
export const SODRA_FORM_IDS = {
  SAM: '{963BF380-47C3-4B69-A7F7-1B4593572CFE}',
  '1-SD': '{BE195D7B-114A-408B-9BCD-61DE0E41D8CE}',
  '2-SD': '{BE53CB69-1964-4A09-97F4-406B16C010A8}',
} as const;

// Employment contract types (field A7, for three-digit codes also A40).
export const CONTRACT_TYPES: Record<string, string> = {
  '01': 'neterminuota darbo sutartis', '02': 'terminuota darbo sutartis',
  '031': 'terminuota laikinojo darbo sutartis', '032': 'neterminuota laikinojo darbo sutartis',
  '04': 'pameistrystės darbo sutartis', '05': 'projektinio darbo sutartis',
  '061': 'terminuota darbo vietos dalijimosi darbo sutartis', '062': 'neterminuota darbo vietos dalijimosi darbo sutartis',
  '071': 'terminuota darbo keliems darbdaviams sutartis', '072': 'neterminuota darbo keliems darbdaviams sutartis',
  '081': 'terminuota sezoninio darbo sutartis', '082': 'neterminuota sezoninio darbo sutartis',
};
const CONTRACT_GROUPS: Record<string, string> = {
  '03': 'laikinojo darbo sutartis', '06': 'darbo vietos dalijimosi darbo sutartis', '07': 'darbo keliems darbdaviams sutartis', '08': 'sezoninio darbo sutartis',
};

// Grounds of dismissal under the Labour Code (K01) offered by the 2-SD form: article.part.point; "-" is the form's own value.
export const LABOUR_CODE_GROUNDS = ('53.-.1 53.-.2 53.-.3 53.-.4 53.-.5 53.-.6 53.-.7 54.1. 55.1. 56.1.1 56.1.2 56.1.3 56.1.4 57.1.1 57.1.2 57.1.3 57.1.4 57.1.5 58.1. 58.2.1 58.2.2 59.1.1 '
  + '60.1.1 60.1.2 60.1.3 60.1.4 60.1.5 60.1.6 60.1.7 62.2. 107.1. 107.2. 124.1.1 124.1.2 124.1.3 124.1.4 124.-.1 124.-.2 124.-.3 124.-.4 125.1. 125.2. 126.1. 127.1. 127.2. 128.1. 129.1. 129.2. 129.4. 129.5. '
  + '136.1.1 136.1.2 136.1.3 136.1.4 136.1.5 136.1.6 136.2. 136.3.1 136.3.2 137.. 139.1. 139.2. 297.4. 300.4.').split(' ');

export interface Insurer { name: string; code: string; insurerCode: string; phone: string; address: string; manager: string; preparer: string }
export interface Person { firstName: string; lastName: string; personalCode: string; series: string; number: string }
export interface SamRow extends Person { income: number; rate: number; payment: number }

type Fields = [string, string][];
interface Page { name: string; group: string; fields: Fields }

// The form's text fields are upper case and have a fixed number of cells.
const upper = (value: string, max: number) => value.trim().toLocaleUpperCase('lt').slice(0, max);
const money = (value: number) => ffDecimal2(value, true);
const cents = (value: number) => Math.round(value * 100);
const sum = (rows: SamRow[], key: 'income' | 'payment') => rows.reduce((s, r) => s + cents(r[key]), 0) / 100;

// Field A12: the income times the total rate, to the cent.
export const contribution = (income: number, rate: number) => Math.round(cents(income) * Math.round(rate * 100) / 10_000) / 100;

const header = (i: Insurer): Fields => [
  ['InsurerName', upper(i.name, 68)], ['InsurerCode', i.insurerCode], ['JuridicalPersonCode', i.code],
  ['InsurerPhone', i.phone.trim().slice(0, 15)], ['InsurerAddress', upper(i.address, 68)], ['DocDate', ''], ['DocNumber', ''],
];
const footer = (i: Insurer): Fields => [['ManagerFullName', upper(i.manager, 68)], ['PreparatorDetails', upper(i.preparer, 68)]];
const version = (code: string, v: string): Fields => [['FormCode', code], ['FormVersion', v]];
const person = (p: Person | undefined, n: number): Fields => [
  [`PersonCode_${n}`, p?.personalCode ?? ''], [`InsuranceSeries_${n}`, p ? upper(p.series, 2) : ''], [`InsuranceNumber_${n}`, p?.number ?? ''],
  [`PersonFirstName_${n}`, p ? upper(p.firstName, 68) : ''], [`PersonLastName_${n}`, p ? upper(p.lastName, 68) : ''],
];

function render(formDefId: string, pages: Page[], createdOn: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(createdOn) ? createdOn : todayVilnius();
  const group = (p: Page, inner = '') => `<Group Name="${xmlEscape(p.group)}"><ListPages><ListPage>${p.name}</ListPage></ListPages>${inner}</Group>`;
  const body = pages.map((p, i) => [
    `      <Page PageDefName="${p.name}" PageNumber="${i + 1}">`,
    `        <Fields Count="${p.fields.length}">`,
    ...p.fields.map(([name, value]) => value === '' ? `          <Field Name="${name}"/>` : `          <Field Name="${name}">${xmlEscape(value)}</Field>`),
    '        </Fields>',
    '      </Page>',
  ].join('\r\n'));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<FFData Version="1" CreatedByApp="kontas.download" CreatedByLogin="" CreatedOn="${date}">`,
    `  <Form FormDefId="${formDefId}" FormLocation="">`,
    `    <DocumentPages>${group(pages[0], pages.slice(1).map(p => group(p)).join(''))}</DocumentPages>`,
    `    <Pages Count="${pages.length}">`,
    ...body,
    '    </Pages>',
    '  </Form>',
    '</FFData>',
    '',
  ].join('\r\n');
}

const ROWS_PER_PAGE = 6;
export function buildSamFfdata(input: { insurer: Insurer; year: number; month: number; rows: SamRow[]; createdOn: string }): string {
  const { insurer, rows } = input;
  if (!rows.length) throw new Error('SAM: no rows');
  const chunks: SamRow[][] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_PAGE) chunks.push(rows.slice(i, i + ROWS_PER_PAGE));
  const title: Fields = [
    ...header(insurer),
    ['CycleYear', String(input.year)], ['CycleMonth', String(input.month)],
    ['RevisedDocument', '0'], ['RevisedCycleYear', ''], ['RevisedCycleMonth', ''],
    ['Appendixes2', '1'], ['Apdx2PageCount', String(chunks.length)], ['Apdx2PersonCount', String(rows.length)],
    ['Apdx2InsIncomeSum', money(sum(rows, 'income'))], ['Apdx2PaymentSum', money(sum(rows, 'payment'))],
    ['Appendixes3', '0'], ['Apdx3PageCount', ''], ['Apdx3PersonCount', ''], ['Apdx3InsIncomeSum', ''], ['Apdx3PaymentSum', ''],
    ['ApdxPageCountTotal', String(chunks.length)],
    ...footer(insurer), ...version('SAM', '07'),
  ];
  const annex = chunks.map((chunk, page): Page => ({
    name: 'SAM3SD', group: 'Priedas SAM3SD',
    fields: [
      ...Array.from({ length: ROWS_PER_PAGE }, (_, i): Fields => {
        const r = chunk[i] as SamRow | undefined, n = i + 1;
        return [[`RowNumber_${n}`, r ? String(page * ROWS_PER_PAGE + n) : ''], ...person(r, n),
          [`InsIncomeSum_${n}`, r ? money(r.income) : ''], [`TaxRate_${n}`, r ? money(r.rate) : ''], [`PaymentSum_${n}`, r ? money(r.payment) : '']];
      }).flat(),
      ['InsIncomePage', money(sum(chunk, 'income'))], ['PaymentPage', money(sum(chunk, 'payment'))],
      ['InsurerCode', insurer.insurerCode], ['PageNumber', String(page + 1)], ['PageTotal', String(chunks.length)], ['DocDate', ''], ['DocNumber', ''],
      ...version('SAM3SD', '07'),
    ],
  }));
  return render(SODRA_FORM_IDS.SAM, [{ name: 'SAM', group: 'Forma', fields: title }, ...annex], input.createdOn);
}

// One insured person per notice: reason 01, hired under an employment contract.
export function build1SdFfdata(input: { insurer: Insurer; person: Person; startDate: string; contractCode: string; professionCode: string; foreigner: boolean; birthDate: string; foreignCode: string; createdOn: string }): string {
  const { insurer, contractCode: code } = input;
  const long = code.length === 3;
  const fields: Fields = [
    ['PageNumber', '1'], ['PageTotal', '1'], ...header(insurer), ['PersonCountTotal', '1'],
    ['RowNumber_1', '1'], ...person(input.person, 1), ['PersonBirthDate_1', input.foreigner ? input.birthDate : ''],
    ['InsuranceStartDate_1', input.startDate],
    ...[1, 2, 3, 4].map((n): [string, string] => [`PersonProfession_${n}_1`, input.professionCode[n - 1] ?? '']),
    ['PersonForeignCode_1', input.foreigner ? input.foreignCode : ''],
    ['ReasonCode_1', '01'], ['ReasonText_1', upper('priėmimas į darbą (pagal darbo sutartį)', 65)],
    ['ReasonDetCode_1', code.slice(0, 2)], ['ReasonDetText_1', upper(long ? CONTRACT_GROUPS[code.slice(0, 2)] : CONTRACT_TYPES[code], 58)],
    ['ReasonDetTypeCode_1', long ? code : ''], ['ReasonDetTypeText_1', long ? upper(CONTRACT_TYPES[code], 63) : ''],
    ...footer(insurer), ['U1Group_1', input.foreigner ? '2' : '1'], ...version('1-SD', '11'),
  ];
  return render(SODRA_FORM_IDS['1-SD'], [{ name: '1-SD', group: 'Forma', fields }], input.createdOn);
}

// One insured person per notice: reason 02, dismissed under an employment contract.
export function build2SdFfdata(input: { insurer: Insurer; row: SamRow; endDate: string; law: string; lawName: string; article: string; part: string; point: string; months: number; createdOn: string }): string {
  const { insurer, row } = input;
  const fields: Fields = [
    ...header(insurer), ['PersonCountTotal', '1'], ['InsIncomeTotal', money(row.income)], ['PaymentTotal', money(row.payment)],
    ['RowNumber_1', '1'], ...person(row, 1), ['InsuranceEndDate_1', input.endDate],
    ['ReasonCode_1', '02'], ['ReasonText_1', upper('atleidimas iš darbo (pagal darbo sutartį)', 65)],
    ['ReasonDetCode_1', input.law], ['ReasonDetText_1', upper(input.lawName, 58)],
    ['LawActArticle_1', input.article], ['LawActPart_1', input.part], ['LawActSubsection_1', input.point],
    ['CompensatedMonthsCount_1', String(input.months).replace('.', ',')],
    ['InsIncomeSum_1', money(row.income)], ['TaxRate_1', money(row.rate)], ['PaymentSum_1', money(row.payment)],
    ...footer(insurer), ['PageNumber', '1'], ['PageTotal', '1'], ...version('2-SD', '09'),
  ];
  return render(SODRA_FORM_IDS['2-SD'], [{ name: '2-SD', group: 'Forma', fields }], input.createdOn);
}
