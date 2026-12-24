import type { Namespace } from './types';

const rows: [string, string, string, string][] = [
  ['title', 'Visų įmonių suvestinė', 'Сводка по всем компаниям', 'All companies at a glance'],
  ['subtitle', 'Terminai ir nebaigti darbai visose įmonėse. Paspaudus skaičių, programa persijungia į tą įmonę ir atidaro reikiamą puslapį.', 'Сроки и незаконченные дела по всем компаниям. При нажатии на число программа переключается на эту компанию и открывает нужную страницу.', 'Deadlines and unfinished work in every company. Pressing a number switches to that company and opens the right page.'],
  ['search', 'Įmonės pavadinimas arba kodas', 'Название или код компании', 'Company name or code'],
  ['onlyWork', 'Tik kur yra darbo', 'Только где есть работа', 'Only with work to do'],
  ['shown', 'Rodoma: {shown} iš {total}', 'Показано: {shown} из {total}', 'Shown: {shown} of {total}'],
  ['col_company', 'Įmonė', 'Компания', 'Company'],
  ['col_deadlines', 'Nepateiktos ataskaitos', 'Несданные отчёты', 'Reports to file'],
  ['col_documents', 'Neapdoroti dokumentai', 'Необработанные документы', 'Documents to process'],
  ['col_payments', 'Nesusieti mokėjimai', 'Непривязанные платежи', 'Unlinked payments'],
  ['col_approvals', 'Laukia tvirtinimo', 'Ждут согласования', 'Waiting for approval'],
  ['col_overdue', 'Vėluojantys pirkėjai', 'Просрочено покупателями', 'Overdue from customers'],
  ['col_periods', 'Laikotarpiai', 'Периоды', 'Periods'],
  ['noDeadlines', 'Artimiausiu metu nėra', 'В ближайшее время нет', 'None soon'],
  ['late', 'vėluoja', 'просрочено', 'late'],
  ['statements', 'Fin. ataskaitos', 'Фин. отчётность', 'Annual statements'],
  ['bankThrough', 'Bankas iki {date}', 'Банк по {date}', 'Bank through {date}'],
  ['noBank', 'Banko įrašų nėra', 'Записей банка нет', 'No bank records'],
  ['mine', 'Jūsų eilė: {count}', 'Ваша очередь: {count}', 'Your turn: {count}'],
  ['lockedThrough', 'Uždaryta iki {date}', 'Закрыто по {date}', 'Closed through {date}'],
  ['notLocked', 'Laikotarpiai neuždaryti', 'Периоды не закрыты', 'No closed periods'],
  ['openMonths', 'Neuždarytų mėnesių: {count}', 'Незакрытых месяцев: {count}', 'Open months: {count}'],
  ['openYear', '{year} m. neuždaryti', '{year} год не закрыт', 'Year {year} is not closed'],
  ['failed', 'Šios įmonės duomenų perskaityti nepavyko.', 'Не удалось прочитать данные этой компании.', 'The data of this company could not be read.'],
  ['nothing', 'Tokių įmonių nėra.', 'Таких компаний нет.', 'There are no such companies.'],
  ['excelDeadline', 'Artimiausias terminas', 'Ближайший срок', 'Nearest deadline'],
  ['excelLate', 'Vėluojančios ataskaitos', 'Просроченные отчёты', 'Late reports'],
  ['excelPaymentsSum', 'Nesusieta suma', 'Непривязанная сумма', 'Unlinked amount'],
  ['excelBank', 'Bankas iki', 'Банк по', 'Bank through'],
  ['excelOverdueSum', 'Vėluojanti suma', 'Просроченная сумма', 'Overdue amount'],
  ['excelLocked', 'Uždaryta iki', 'Закрыто по', 'Closed through'],
  ['note', 'Terminai: 60 dienų atgal ir 30 dienų į priekį, pagal kiekvienos įmonės mokesčių kalendoriaus nustatymus. Kalendoriuje išjungtos ataskaitos čia nerodomos.', 'Сроки: 60 дней назад и 30 дней вперёд, по настройкам налогового календаря каждой компании. Отчёты, выключенные в календаре, здесь не показываются.', 'Deadlines: 60 days back and 30 days ahead, by the tax calendar settings of each company. Reports switched off in the calendar are not shown here.'],
];

const build = (i: number) => Object.fromEntries(rows.map(r => [r[0], r[i]]));
const bureau: Namespace = { lt: build(1), ru: build(2), en: build(3) };
export default bureau;
