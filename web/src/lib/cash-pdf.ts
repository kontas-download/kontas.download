import type { Content, TDocumentDefinitions, TableCell } from 'pdfmake/interfaces';
import { renderPdf } from './invoice-pdf';
import { amountInWords, orderLabel, type CashBook, type CashOrder } from './cash-book';

export interface CashCompany { name: string; code?: string | null; address?: string | null }
type Order = CashOrder & { cancelled: boolean };
const money = (v: number) => v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const signature = (label: string): Content => ({
  columns: [{ text: label, width: 120, color: '#475569' }, { stack: [{ canvas: [{ type: 'line', x1: 0, y1: 12, x2: 380, y2: 12, lineWidth: 0.5, lineColor: '#64748b' }] }, { text: '(pareigos, vardas, pavardė, parašas)', fontSize: 7, color: '#64748b', margin: [0, 2, 0, 0] }] }],
  margin: [0, 12, 0, 0],
});
const head = (c: CashCompany): Content => ({ stack: [{ text: c.name, bold: true, fontSize: 11 }, { text: [c.code ? `Įmonės kodas ${c.code}` : '', c.address || ''].filter(Boolean).join(', '), fontSize: 8, color: '#475569' }] });

export function cashOrderDefinition(company: CashCompany, o: Order): TDocumentDefinitions {
  const income = o.type === 'IN';
  const field = (label: string, value: string, bold = false): Content => ({ columns: [{ text: label, width: 120, color: '#475569' }, { text: value || '—', bold }], margin: [0, 4, 0, 0] });
  // The copy of the payer carries no accounts of the company.
  const copy = (own: boolean): Content => ({
    unbreakable: true,
    stack: [
      { columns: [head(company), { text: own ? 'Įmonės egzempliorius' : 'Mokėtojo egzempliorius', width: 120, alignment: 'right', fontSize: 8, color: '#64748b' }] },
      { text: income ? 'KASOS PAJAMŲ ORDERIS' : 'KASOS IŠLAIDŲ ORDERIS', bold: true, fontSize: 15, alignment: 'center', margin: [0, 16, 0, 2] },
      { text: `Nr. ${orderLabel(o)}, ${o.date}`, alignment: 'center', margin: [0, 0, 0, 10] },
      ...(o.cancelled ? [{ text: 'ANULIUOTAS', bold: true, color: '#be123c', alignment: 'center' as const, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
      field(income ? 'Gauta iš' : 'Išmokėta', o.party, true),
      field('Pagrindas', o.basis),
      field('Suma', `${money(o.amount)} EUR`, true),
      field('Suma žodžiais', amountInWords(o.amount)),
      ...(own ? [field('Korespondencija', income ? `D 272 / K ${o.account}` : `D ${o.account} / K 272`)] : []),
      signature(income ? 'Pinigus priėmė' : 'Pinigus išmokėjo'),
      signature(income ? 'Pinigus įmokėjo' : 'Pinigus gavo'),
    ],
  });
  return {
    pageSize: 'A4', pageMargins: [40, 40, 40, 40], defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.15 }, info: { title: orderLabel(o), author: company.name },
    content: income ? [copy(true), { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, dash: { length: 4 }, lineWidth: 0.5, lineColor: '#94a3b8' }], margin: [0, 28, 0, 28] }, copy(false)] : [copy(true)],
  };
}

export function cashBookDefinition(company: CashCompany, book: CashBook): TDocumentDefinitions {
  const right = (text: string, bold = false): TableCell => ({ text, alignment: 'right', bold });
  const total = (label: string, values: string[]): TableCell[] => [{ text: label, colSpan: 4, bold: true }, {}, {}, {}, ...values.map(v => right(v, true))];
  const body: TableCell[][] = [
    ['Data', 'Orderis', 'Iš ko gauta / kam išmokėta, pagrindas', 'Kor. sąsk.', 'Pajamos', 'Išlaidos', 'Likutis'].map((text, i) => ({ text, bold: true, fillColor: '#e2e8f0', alignment: i > 3 ? 'right' as const : 'left' as const })),
    total('Likutis laikotarpio pradžioje', ['', '', money(book.opening)]),
    ...book.rows.map((r): TableCell[] => [r.date, r.order?.label ?? '—', [r.party, r.docNumber, r.description].filter(Boolean).join(', '), r.account, right(r.type === 'IN' ? money(r.amount) : ''), right(r.type === 'OUT' ? money(r.amount) : ''), right(money(r.balance))]),
    total('Iš viso ir likutis laikotarpio pabaigoje', [money(book.income), money(book.expense), money(book.closing)]),
  ];
  return {
    pageSize: 'A4', pageMargins: [36, 40, 36, 44], defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.15 }, info: { title: 'Kasos knyga', author: company.name },
    footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: 'center', fontSize: 8, color: '#64748b' }),
    content: [
      head(company), { text: 'KASOS KNYGA', bold: true, fontSize: 15, alignment: 'center', margin: [0, 14, 0, 2] }, { text: `${book.from} – ${book.to}, EUR`, alignment: 'center', margin: [0, 0, 0, 12] },
      { table: { headerRows: 1, widths: [52, 50, '*', 42, 52, 52, 56], body }, layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#cbd5e1', vLineColor: () => '#cbd5e1' } },
      ...(book.cancelled.length ? [{ text: `Anuliuoti orderiai: ${book.cancelled.map(o => o.label).join(', ')}`, margin: [0, 8, 0, 0] as [number, number, number, number], fontSize: 8 }] : []),
      { stack: [signature('Kasos knygą tvarko')], unbreakable: true, margin: [0, 12, 0, 0] },
    ],
  };
}

export const renderCashOrder = (company: CashCompany, order: Order) => renderPdf(cashOrderDefinition(company, order));
export const renderCashBook = (company: CashCompany, book: CashBook) => renderPdf(cashBookDefinition(company, book));
