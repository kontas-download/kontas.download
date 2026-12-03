import type { Namespace } from './types';

// [key, lt, ru, en]
const rows: [string, string, string, string][] = [
  ['title', 'Kasa', 'Касса', 'Cash desk'],
  ['intro', 'Visos grynųjų pinigų operacijos (sąskaita 272): grynaisiais apmokėtos sąskaitos, pinigų išėmimas ar įnešimas į banką ir žurnalo įrašai. Kiekvienai operacijai galima išrašyti kasos orderį.', 'Все операции с наличными (счёт 272): счета, оплаченные наличными, снятие и внесение денег в банк и записи журнала. На каждую операцию можно выписать кассовый ордер.', 'All cash movements (account 272): invoices paid in cash, bank withdrawals and deposits, and journal entries. A cash order can be issued for each movement.'],
  ['help', 'Kaip naudotis', 'Как пользоваться', 'How to use'],
  ['from', 'Nuo', 'С', 'From'],
  ['to', 'Iki', 'По', 'To'],
  ['show', 'Rodyti', 'Показать', 'Show'],
  ['bookPdf', 'Kasos knyga (PDF)', 'Кассовая книга (PDF)', 'Cash book (PDF)'],
  ['negative', 'Kasos likutis {date} tapo neigiamas. Taip būti negali: trūksta pajamų įrašo arba išlaidos įrašytos ne ta data.', 'Остаток кассы {date} стал отрицательным. Так быть не может: не хватает записи прихода или расход записан не той датой.', 'The cash balance became negative on {date}. This cannot happen: an income entry is missing or an expense has the wrong date.'],
  ['date', 'Data', 'Дата', 'Date'],
  ['party', 'Iš ko gauta / kam išmokėta', 'От кого получено / кому выдано', 'Received from / paid to'],
  ['account', 'Kor. sąsk.', 'Корр. счёт', 'Account'],
  ['income', 'Pajamos', 'Приход', 'In'],
  ['expense', 'Išlaidos', 'Расход', 'Out'],
  ['balance', 'Likutis', 'Остаток', 'Balance'],
  ['order', 'Orderis', 'Ордер', 'Order'],
  ['issue', 'Išrašyti orderį', 'Выписать ордер', 'Issue order'],
  ['opening', 'Likutis laikotarpio pradžioje', 'Остаток на начало периода', 'Opening balance'],
  ['closing', 'Iš viso ir likutis pabaigoje', 'Итого и остаток на конец', 'Totals and closing balance'],
  ['none', 'Grynųjų pinigų operacijų šiuo laikotarpiu nėra.', 'Операций с наличными за этот период нет.', 'No cash movements in this period.'],
  ['cancelled', 'Anuliuoti orderiai (operacija pašalinta arba pakeista):', 'Аннулированные ордера (операция удалена или изменена):', 'Cancelled orders (the movement was removed or changed):'],
  ['orderLink', 'Kasos orderis', 'Кассовый ордер', 'Cash order'],
];

const build = (i: number) => Object.fromEntries(rows.map(r => [r[0], r[i]]));
const cash: Namespace = { lt: build(1), ru: build(2), en: build(3) };
export default cash;
