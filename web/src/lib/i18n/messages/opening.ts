import type { Namespace } from './types';

const rows: [string, string, string, string][] = [
  ['title', 'Pradiniai likučiai', 'Начальные остатки', 'Opening balances'],
  ['intro', 'Sąskaitų likučiai tą dieną, nuo kurios apskaita vedama programoje (pvz. iš ankstesnės programos apyvartos žiniaraščio). Kiekviena eilutė įregistruojama su suvestine sąskaita 390; debetas turi būti lygus kreditui, todėl 390 lieka be likučio. Pirkėjų ir tiekėjų skoloms nurodykite kontrahentą.', 'Остатки счетов на день, с которого учёт ведётся в программе (например, из оборотной ведомости прежней программы). Каждая строка проводится через сводный счёт 390; дебет должен равняться кредиту, поэтому на 390 остатка не остаётся. Для долгов покупателей и поставщиков укажите контрагента.', 'Account balances on the day the books start in the program (for example from the trial balance of the previous program). Each line is posted against the summary account 390; debits must equal credits, so 390 has no balance. Enter the counterparty for customer and supplier debts.'],
  ['date', 'Pradinių likučių data', 'Дата начальных остатков', 'Opening date'],
  ['savedOn', 'Įregistruota {date}: {n} eil.', 'Проведено на {date}: строк {n}', 'Posted on {date}: {n} lines'],
  ['warnBefore', 'Prieš {date} programoje jau yra {n} kitų įrašų: pradiniai likučiai juos dubliuotų. Pradinius likučius naudokite tik nuo dienos, nuo kurios ankstesnių įrašų nėra.', 'До {date} в программе уже есть {n} других записей: начальные остатки их задублируют. Используйте начальные остатки только с даты, до которой записей нет.', 'There are already {n} other entries before {date}: the opening balances would double them. Use opening balances only from a day with no earlier entries.'],
  ['confirmBefore', 'Prieš šią datą jau yra {n} įrašų. Vis tiek išsaugoti pradinius likučius?', 'До этой даты уже есть записей: {n}. Всё равно сохранить начальные остатки?', 'There are {n} entries before this date. Save the opening balances anyway?'],
  ['locked', 'Pradinių likučių data patenka į užrakintą laikotarpį: keisti negalima.', 'Дата начальных остатков в заблокированном периоде: изменить нельзя.', 'The opening date is in a locked period: it cannot be changed.'],
  ['pasteTitle', 'Įklijuoti iš skaičiuoklės', 'Вставить из таблицы', 'Paste from a spreadsheet'],
  ['pasteHint', 'Kiekvienoje eilutėje: sąskaita; debetas; kreditas; kontrahentas (nebūtina). Skyriklis – tabuliacija (kopijuojant iš Excel), kabliataškis arba kablelis. Antraštės eilutė praleidžiama.', 'В каждой строке: счёт; дебет; кредит; контрагент (необязательно). Разделитель — табуляция (при копировании из Excel), точка с запятой или запятая. Строка заголовка пропускается.', 'One line each: account; debit; credit; counterparty (optional). Separator: tab (copying from Excel), semicolon or comma. A header line is skipped.'],
  ['pasteApply', 'Perkelti į lentelę', 'Перенести в таблицу', 'Move to the table'],
  ['pasteNothing', 'Neatpažinta nė viena eilutė.', 'Не распознано ни одной строки.', 'No line was recognised.'],
  ['pasteSkipped', 'Praleistos eilutės: {list}', 'Пропущены строки: {list}', 'Skipped lines: {list}'],
  ['pasteDone', 'Perkelta eilučių: {n}. Patikrinkite ir išsaugokite.', 'Перенесено строк: {n}. Проверьте и сохраните.', 'Lines moved: {n}. Check and save.'],
  ['account', 'Sąskaita', 'Счёт', 'Account'],
  ['accountName', 'Pavadinimas', 'Название', 'Name'],
  ['unknown', 'Nėra sąskaitų plane', 'Нет в плане счетов', 'Not in the chart'],
  ['debit', 'Debetas', 'Дебет', 'Debit'],
  ['credit', 'Kreditas', 'Кредит', 'Credit'],
  ['client', 'Kontrahentas', 'Контрагент', 'Counterparty'],
  ['remove', 'Pašalinti eilutę', 'Удалить строку', 'Remove line'],
  ['total', 'Iš viso', 'Итого', 'Total'],
  ['balanced', 'Debetas lygus kreditui', 'Дебет равен кредиту', 'Debits equal credits'],
  ['difference', 'Skirtumas: {amount}', 'Разница: {amount}', 'Difference: {amount}'],
  ['lineN', '{n} eilutė:', 'Строка {n}:', 'Line {n}:'],
  ['save', 'Išsaugoti pradinius likučius', 'Сохранить начальные остатки', 'Save the opening balances'],
  ['saved', 'Pradiniai likučiai įregistruoti.', 'Начальные остатки проведены.', 'The opening balances are posted.'],
  ['clear', 'Ištrinti pradinius likučius', 'Удалить начальные остатки', 'Delete the opening balances'],
  ['confirmClear', 'Ištrinti visus pradinių likučių įrašus?', 'Удалить все записи начальных остатков?', 'Delete all opening balance entries?'],
  ['cleared', 'Pradiniai likučiai ištrinti.', 'Начальные остатки удалены.', 'The opening balances are deleted.'],
];

const build = (i: number) => Object.fromEntries(rows.map(r => [r[0], r[i]]));
const opening: Namespace = { lt: build(1), ru: build(2), en: build(3) };
export default opening;
