import type { HelpPage } from './types';

export const accountingPages: HelpPage[] = [
  {
    slug: 'ledger',
    group: 'accounting',
    appHref: '/ledger',
    sources: ['lt-financial-accounting-law', 'lt-business-accounting-standards'],
    text: {
      lt: {
        title: 'Didžioji knyga (žurnalas)',
        summary: 'Automatiniai ir rankiniai buhalteriniai įrašai.',
        purpose: ['Didžiojoje knygoje matomi visi įmonės įrašai: debetas, kreditas, suma, data ir šaltinis. Iš jų sudaromas apyvartos žiniaraštis, pelno (nuostolių) ataskaita ir balansas.'],
        steps: [
          'Atidarykite „Didžioji knyga (Žurnalas)“ ir filtruokite pagal laikotarpį ar sąskaitą.',
          'Rankiniam įrašui (pvz. nusidėvėjimas, atsargų nurašymas, sukauptos sąnaudos) įveskite datą, debeto ir kredito sąskaitas, sumą ir aprašymą.',
          'Automatinius įrašus taisykite per jų šaltinio dokumentą (pardavimą, pirkimą, banko operaciją, darbo užmokestį).',
        ],
        rules: [
          'Data, debetas, kreditas ir suma privalomi.',
          'Automatinių įrašų (pardavimų, pirkimų, banko, DU) redaguoti ar trinti tiesiogiai negalima; ištrynus šaltinio dokumentą jo įrašai pašalinami.',
          'Rankiniai įrašai išsaugomi ir automatiškai neperskaičiuojami.',
          'Istoriniai įrašai tyliai neperrašomi ir nepildomi atgaline data.',
          'Uždarytame laikotarpyje įrašų kurti, keisti ar trinti negalima.',
          'Numatytosios sąskaitos (2410, 4430, 2444, 4492, 5001, 6118, 2710, 6304, 4480–4482) yra programos susitarimas, o ne automatinis kiekvienos ūkinės operacijos klasifikavimas.',
        ],
        mistakes: [
          'Bandoma pataisyti automatinį įrašą ranka – pakeiskite šaltinio dokumentą.',
          'Rankiniu įrašu dubliuojama operacija, kurią jau įregistravo dokumentas.',
        ],
      },
      ru: {
        title: 'Главная книга (журнал)',
        summary: 'Автоматические и ручные бухгалтерские проводки.',
        purpose: ['В главной книге видны все проводки компании: дебет, кредит, сумма, дата и источник. Из них строятся оборотная ведомость, отчёт о прибыли и баланс.'],
        steps: [
          'Откройте «Главная книга (журнал)» и отфильтруйте по периоду или счёту.',
          'Для ручной проводки (например, амортизация, списание запасов, начисленные расходы) введите дату, счета дебета и кредита, сумму и описание.',
          'Автоматические проводки исправляйте через их исходный документ (продажа, покупка, банковская операция, зарплата).',
        ],
        rules: [
          'Дата, дебет, кредит и сумма обязательны.',
          'Автоматические проводки (продажи, покупки, банк, зарплата) нельзя редактировать или удалять напрямую; при удалении исходного документа его проводки удаляются.',
          'Ручные проводки сохраняются и автоматически не пересчитываются.',
          'Исторические проводки не переписываются молча и не дополняются задним числом.',
          'В закрытом периоде проводки нельзя создавать, изменять или удалять.',
          'Счета по умолчанию (2410, 4430, 2444, 4492, 5001, 6118, 2710, 6304, 4480–4482) — соглашение программы, а не автоматическая классификация каждой хозяйственной операции.',
        ],
        mistakes: [
          'Попытка исправить автоматическую проводку вручную — измените исходный документ.',
          'Ручная проводка дублирует операцию, уже отражённую документом.',
        ],
      },
      en: {
        title: 'General ledger (journal)',
        summary: 'Automatic and manual journal entries.',
        purpose: ['The general ledger shows all company entries: debit, credit, amount, date and source. The trial balance, income statement and balance sheet are built from it.'],
        steps: [
          'Open "General ledger (journal)" and filter by period or account.',
          'For a manual entry (for example depreciation, stock write-off, accruals) enter the date, debit and credit accounts, amount and description.',
          'Correct automatic entries through their source document (sale, purchase, bank transaction, payroll).',
        ],
        rules: [
          'Date, debit, credit and amount are required.',
          'Automatic entries (sales, purchases, bank, payroll) cannot be edited or deleted directly; deleting the source document removes its entries.',
          'Manual entries are preserved and never recalculated automatically.',
          'Historical entries are not silently rewritten or backfilled.',
          'Entries in a locked period cannot be created, changed or deleted.',
          'The default accounts (2410, 4430, 2444, 4492, 5001, 6118, 2710, 6304, 4480–4482) are application conventions, not an automatic classification of every economic transaction.',
        ],
        mistakes: [
          'Trying to fix an automatic entry by hand: change the source document.',
          'A manual entry duplicating a transaction already posted by a document.',
        ],
      },
    },
  },
  {
    slug: 'reports',
    group: 'accounting',
    appHref: '/financial-statements',
    sources: ['lt-financial-accounting-law', 'lt-business-accounting-standards'],
    text: {
      lt: {
        title: 'Apyvartos žiniaraštis, pelno (nuostolių) ataskaita ir balansas',
        summary: 'Ataskaitos, sudaromos iš didžiosios knygos įrašų.',
        purpose: [
          'Apyvartos žiniaraštis rodo kiekvienos sąskaitos pradinį likutį, debeto ir kredito apyvartas ir galutinį likutį pasirinktam laikotarpiui bei tikrina, ar debetas lygus kreditui.',
          'Pelno (nuostolių) ataskaita ir balansas sugrupuoja sąskaitas pagal sąskaitų plano klases (5 – pajamos, 6 – sąnaudos, 1–4 – turtas, nuosavas kapitalas ir įsipareigojimai) ir parodo, ar balansas subalansuotas.',
        ],
        steps: [
          'Atidarykite „Apyvartos žiniaraštis“, pasirinkite laikotarpį ir, jei reikia, sąskaitų klasę.',
          'Patikrinkite, ar rodoma „subalansuota“. Jei ne – ieškokite klaidingų rankinių įrašų.',
          'Atidarykite „Pelno ataskaita ir Balansas“, pasirinkite metus arba visą laikotarpį ir skirtuką.',
          'Spausdinkite arba išsaugokite PDF per naršyklės spausdinimą.',
        ],
        rules: [
          'Ataskaitos skaičiuojamos tik iš didžiosios knygos; dokumentai be įrašų į jas nepatenka.',
          'Grupavimas pagal sąskaitų kodų pradžią yra supaprastintas. Oficialias formas rasite puslapyje „Metinės ataskaitos (RC)“.',
          'Pelno mokestis įregistruojamas ir metai uždaromi puslapyje „Metų uždarymas“; kol mokestis neįregistruotas, ataskaitoje rodomas jo įvertis. Atidėjiniai automatiškai neskaičiuojami.',
          'Kitoje programoje per sąskaitą 390 uždarytų metų pajamos ir sąnaudos taip pat rodomos.',
        ],
        mistakes: [
          'Ataskaita laikoma oficialiu finansinių ataskaitų rinkiniu – ji yra vidinė ir skirta peržiūrai.',
          'Naujos sąskaitos kodas neatitinka klasių struktūros (pvz. sąnaudų sąskaita ne 6 klasėje) – ji bus sugrupuota neteisingai.',
        ],
      },
      ru: {
        title: 'Оборотная ведомость, отчёт о прибыли и баланс',
        summary: 'Отчёты, строящиеся по проводкам главной книги.',
        purpose: [
          'Оборотная ведомость показывает по каждому счёту начальное сальдо, дебетовые и кредитовые обороты и конечное сальдо за выбранный период и проверяет равенство дебета и кредита.',
          'Отчёт о прибыли и баланс группируют счета по классам плана счетов (5 — доходы, 6 — расходы, 1–4 — активы, капитал и обязательства) и показывают, сбалансирован ли баланс.',
        ],
        steps: [
          'Откройте «Оборотная ведомость», выберите период и при необходимости класс счетов.',
          'Проверьте, что показано «сбалансировано». Если нет — ищите ошибочные ручные проводки.',
          'Откройте «Отчёт о прибыли и баланс», выберите год или весь период и вкладку.',
          'Распечатайте или сохраните PDF через печать браузера.',
        ],
        rules: [
          'Отчёты считаются только по главной книге; документы без проводок в них не попадают.',
          'Группировка по началу кода счёта упрощённая. Официальные формы – на странице «Годовая отчётность (RC)».',
          'Налог на прибыль проводится и год закрывается на странице «Закрытие года»; пока налог не проведён, в отчёте показывается его оценка. Резервы автоматически не рассчитываются.',
          'Доходы и расходы года, закрытого в другой программе через счёт 390, тоже показываются.',
        ],
        mistakes: [
          'Отчёт принимают за официальный комплект финансовой отчётности — он внутренний и предназначен для проверки.',
          'Код нового счёта не соответствует структуре классов (например, счёт расходов не в 6 классе) — он будет сгруппирован неверно.',
        ],
      },
      en: {
        title: 'Trial balance, income statement and balance sheet',
        summary: 'Reports built from the general ledger entries.',
        purpose: [
          'The trial balance shows, for each account, the opening balance, debit and credit turnover and closing balance for the chosen period and checks that debit equals credit.',
          'The income statement and balance sheet group accounts by chart classes (5 income, 6 expenses, 1–4 assets, equity and liabilities) and show whether the balance sheet balances.',
        ],
        steps: [
          'Open "Trial balance", choose the period and, if needed, an account class.',
          'Check that it says "balanced". If not, look for wrong manual entries.',
          'Open "Income statement & balance sheet", choose a year or the whole period and the tab.',
          'Print or save as PDF with the browser\'s print function.',
        ],
        rules: [
          'Reports are computed only from the general ledger; documents without entries are not included.',
          'Grouping by account code prefix is simplified. The official forms are on the "Annual statements (RC)" page.',
          'The corporate income tax is posted and the year is closed on the "Year-end closing" page; until the tax is posted the report shows an estimate. Provisions are not calculated automatically.',
          'The income and expenses of a year closed in another program through account 390 are shown as well.',
        ],
        mistakes: [
          'Treating the report as the official financial statements: it is internal and meant for review.',
          'A new account code that does not follow the class structure (for example an expense account outside class 6) is grouped wrongly.',
        ],
      },
    },
  },
  {
    slug: 'cost-objects',
    group: 'accounting',
    appHref: '/cost-objects',
    sources: ['lt-business-accounting-standards'],
    text: {
      lt: {
        title: 'Kaštų objektai',
        summary: 'Pajamos, sąnaudos ir rezultatas pagal projektą, padalinį ar automobilį.',
        purpose: [
          'Kaštų objektas – projektas, padalinys, automobilis ar kita sritis, kurios rezultatą norite matyti atskirai. Dokumentai priskiriami objektui, o ataskaita iš didžiosios knygos parodo kiekvieno objekto pajamas (5 klasė), sąnaudas (6 klasė) ir rezultatą.',
        ],
        steps: [
          'Skirtuke „Objektai“ sukurkite objektus (kodas, pavadinimas, rūšis).',
          'Skirtuke „Priskirti dokumentus“ pasirinkite laikotarpį, pažymėkite pardavimus, pirkimus, banko operacijas ar rankinius įrašus, pasirinkite objektą ir spauskite „Priskirti pažymėtus“.',
          'Skirtuke „Ataskaita“ peržiūrėkite kiekvieno objekto pajamas, sąnaudas ir rezultatą pagal sąskaitas.',
        ],
        rules: [
          'Priskiriamas visas dokumentas; vieno dokumento eilučių skirstyti skirtingiems objektams negalima.',
          'Priskyrimas nekeičia dokumentų ir apskaitos įrašų, todėl galimas ir užrakintu laikotarpiu.',
          'Pakeitus dokumentą, priskyrimas išlieka; ištrynus – pašalinamas.',
          'Naudojamo objekto ištrinti negalima – jį galima išjungti.',
          'Ataskaitoje metų uždarymo įrašai neįtraukiami.',
        ],
        mistakes: [
          'Dalis dokumentų liko nepriskirti – jie rodomi eilutėje „Nepriskirta“.',
          'Ilgalaikio turto nusidėvėjimas ir darbo užmokestis kol kas objektams nepriskiriami.',
        ],
      },
      ru: {
        title: 'Объекты затрат',
        summary: 'Доходы, расходы и результат по проекту, подразделению или автомобилю.',
        purpose: [
          'Объект затрат — проект, подразделение, автомобиль или другое направление, результат которого нужно видеть отдельно. Документы привязываются к объекту, а отчёт по главной книге показывает доходы (класс 5), расходы (класс 6) и результат каждого объекта.',
        ],
        steps: [
          'На вкладке «Объекты» создайте объекты (код, название, вид).',
          'На вкладке «Привязать документы» выберите период, отметьте продажи, закупки, банковские операции или ручные проводки, выберите объект и нажмите «Привязать отмеченные».',
          'На вкладке «Отчёт» смотрите доходы, расходы и результат каждого объекта по счетам.',
        ],
        rules: [
          'Привязывается весь документ; разнести строки одного документа по разным объектам нельзя.',
          'Привязка не меняет документы и проводки, поэтому возможна и в заблокированном периоде.',
          'При изменении документа привязка сохраняется, при удалении — снимается.',
          'Используемый объект удалить нельзя — его можно отключить.',
          'Записи закрытия года в отчёт не входят.',
        ],
        mistakes: [
          'Часть документов осталась без объекта — они видны в строке «Не привязано».',
          'Амортизация основных средств и зарплата пока к объектам не привязываются.',
        ],
      },
      en: {
        title: 'Cost objects',
        summary: 'Income, expenses and result per project, department or vehicle.',
        purpose: [
          'A cost object is a project, department, vehicle or other area whose result you want to see separately. Documents are assigned to an object, and the report from the general ledger shows each object\'s income (class 5), expenses (class 6) and result.',
        ],
        steps: [
          'Create objects (code, name, kind) in the "Objects" tab.',
          'In "Assign documents" choose the period, tick sales, purchases, bank lines or manual entries, choose the object and press "Assign selected".',
          'The "Report" tab shows each object\'s income, expenses and result by account.',
        ],
        rules: [
          'A whole document is assigned; the lines of one document cannot go to different objects.',
          'Assigning does not change documents or entries, so it also works in a locked period.',
          'Editing a document keeps its object; deleting it removes the assignment.',
          'An object in use cannot be deleted, only deactivated.',
          'Year-end closing entries are left out of the report.',
        ],
        mistakes: [
          'Some documents are left unassigned: they show under "Unassigned".',
          'Depreciation and payroll cannot be assigned to objects yet.',
        ],
      },
    },
  },
  {
    slug: 'opening-balances',
    group: 'accounting',
    appHref: '/opening-balances',
    sources: ['lt-financial-accounting-law', 'lt-business-accounting-standards'],
    text: {
      lt: {
        title: 'Pradiniai likučiai',
        summary: 'Sąskaitų likučiai dieną, nuo kurios apskaita vedama programoje.',
        purpose: [
          'Pradėjus apskaitą programoje ne nuo įmonės įsteigimo, įveskite ankstesnės programos apyvartos žiniaraščio galutinius likučius. Kiekviena eilutė įregistruojama su suvestine sąskaita 390, todėl balansas iš karto rodo turtą, kapitalą ir skolas.',
        ],
        steps: [
          'Atidarykite „Pradiniai likučiai“ ir nurodykite datą (dažniausiai metų pradžią).',
          'Įveskite sąskaitas su debeto arba kredito likučiu arba įklijuokite juos iš skaičiuoklės („Įklijuoti iš skaičiuoklės“).',
          'Pirkėjų (2410) ir tiekėjų (4430) skoloms nurodykite kontrahentą, kad suderinimo aktas su juo prasidėtų nuo pradinio likučio.',
          'Kai debetas lygus kreditui, spauskite „Išsaugoti pradinius likučius“.',
        ],
        rules: [
          'Debetas turi būti lygus kreditui; sąskaita 390 lieka be likučio.',
          'Išsaugojus iš naujo, ankstesni pradiniai likučiai pakeičiami visi kartu; kol laikotarpis neužrakintas, juos galima ištrinti.',
          'Jei prieš datą programoje jau yra įrašų, puslapis įspėja: pradiniai likučiai juos dubliuotų.',
          'Pradiniai likučiai nesukuria atvirų sąskaitų faktūrų: banko mokėjimų jiems priskirti negalima, skola rodoma didžiojoje knygoje ir suderinimo akte, bet ne „Skolos ir priminimai“.',
        ],
        mistakes: [
          'Įvesti ir pradinius likučius, ir tų pačių metų dokumentus iki tos datos – suma dubliuojasi.',
          'Kontrahento pavadinimas parašytas kitaip nei kortelėje – eilutė nesusiejama su kontrahentu.',
        ],
      },
      ru: {
        title: 'Начальные остатки',
        summary: 'Остатки счетов на день, с которого учёт ведётся в программе.',
        purpose: [
          'Если учёт в программе начинается не с основания компании, введите конечные остатки из оборотной ведомости прежней программы. Каждая строка проводится через сводный счёт 390, и баланс сразу показывает имущество, капитал и долги.',
        ],
        steps: [
          'Откройте «Начальные остатки» и укажите дату (обычно начало года).',
          'Введите счета с дебетовым или кредитовым остатком или вставьте их из таблицы («Вставить из таблицы»).',
          'Для долгов покупателей (2410) и поставщиков (4430) укажите контрагента, чтобы акт сверки с ним начинался с начального остатка.',
          'Когда дебет равен кредиту, нажмите «Сохранить начальные остатки».',
        ],
        rules: [
          'Дебет должен равняться кредиту; на счёте 390 остатка не остаётся.',
          'При повторном сохранении прежние начальные остатки заменяются целиком; пока период не заблокирован, их можно удалить.',
          'Если до даты в программе уже есть записи, страница предупреждает: начальные остатки их задублируют.',
          'Начальные остатки не создают открытых счетов: банковские платежи к ним привязать нельзя, долг виден в главной книге и акте сверки, но не в «Долгах и напоминаниях».',
        ],
        mistakes: [
          'Ввести и начальные остатки, и документы того же года до этой даты — суммы дублируются.',
          'Название контрагента написано иначе, чем в карточке, — строка не связывается с контрагентом.',
        ],
      },
      en: {
        title: 'Opening balances',
        summary: 'Account balances on the day the books start in the program.',
        purpose: [
          'If the books in the program do not start when the company was founded, enter the closing balances from the trial balance of the previous program. Each line is posted against the summary account 390, so the balance sheet shows assets, equity and debts at once.',
        ],
        steps: [
          'Open "Opening balances" and enter the date (usually the start of the year).',
          'Enter the accounts with a debit or credit balance, or paste them from a spreadsheet ("Paste from a spreadsheet").',
          'For customer (2410) and supplier (4430) debts enter the counterparty, so the reconciliation act with it starts from the opening balance.',
          'When debits equal credits, press "Save the opening balances".',
        ],
        rules: [
          'Debits must equal credits; account 390 has no balance.',
          'Saving again replaces the previous opening balances as a whole; while the period is not locked they can be deleted.',
          'If there are entries before the date, the page warns: the opening balances would double them.',
          'Opening balances do not create open invoices: bank payments cannot be linked to them; the debt shows in the general ledger and the reconciliation act, not in debts and reminders.',
        ],
        mistakes: [
          'Entering both opening balances and documents of the same year before that date doubles the amounts.',
          'A counterparty name typed differently from its card does not link the line to it.',
        ],
      },
    },
  },
  {
    slug: 'year-close',
    group: 'accounting',
    appHref: '/year-close',
    sources: ['lt-financial-accounting-law', 'lt-business-accounting-standards'],
    text: {
      lt: {
        title: 'Metų uždarymas ir pelno mokestis',
        summary: 'Pelno mokesčio įrašas ir pajamų bei sąnaudų sąskaitų uždarymas į metų rezultatą.',
        purpose: [
          'Metų pabaigoje įregistruojamas ataskaitinių metų pelno mokestis (D 6900 / K 4470), o visos 5 ir 6 klasės sąskaitos uždaromos į ataskaitinių metų rezultatą (3411). Taip balanse metų rezultatas matomas nuosavame kapitale.',
        ],
        steps: [
          'Atidarykite „Metų uždarymas“ ir pasirinkite metus bei pelno mokesčio tarifą.',
          'Jei yra neapmokėtų tiekėjų sąskaitų užsienio valiuta, pirmiausia peržiūrėkite skyrių „Valiutos skolų perkainojimas“ ir spauskite „Įregistruoti perkainojimą“.',
          'Patikrinkite pelną prieš apmokestinimą ir siūlomą pelno mokestį. Jei PLN204 pildėte neleidžiamus atskaitymus, lengvatas ar perkeliamus nuostolius, įrašykite galutinę mokesčio sumą.',
          'Jei reikia, pažymėkite „perkelti rezultatą į 3421“: kitų metų sausio 1 d. rezultatas perkeliamas į ankstesnių metų rezultatą.',
          'Spauskite „Uždaryti metus“. Pateikę ataskaitas, užrakinkite laikotarpį įmonės nustatymuose.',
        ],
        rules: [
          'Pelno mokestis siūlomas pagal PLN204 juodraštį be koregavimų; galutinė suma – jūsų atsakomybė.',
          'Perkainojamos tik tiekėjų sąskaitos, sukurtos iš gauto dokumento užsienio valiuta ir neapmokėtos iki datos; kursas – Europos centrinio banko tos dienos (arba artimiausios ankstesnės) kursas. Skirtumas registruojamas 6803 arba 5803 ir kitą dieną atstatomas.',
          'Jau įregistruotas 69 sąskaitų mokestis įskaičiuojamas ir antrą kartą neregistruojamas.',
          'Pelno (nuostolių) ataskaita ir PLN204 uždarymo įrašų nemato, todėl uždarytų metų pajamos ir sąnaudos rodomos kaip anksčiau.',
          'Kol laikotarpis neužrakintas, uždarymą galima atšaukti: ištrinami uždarymo įrašai, perkėlimas į 3421 ir uždarymo įregistruotas mokestis.',
        ],
        mistakes: [
          'Metai uždaryti, o vėliau pridėtas ar pakeistas jų įrašas: puslapis tai parodo – atšaukite uždarymą ir uždarykite iš naujo.',
          'Pelno mokestis įregistruotas ir rankiniu įrašu, ir uždarant: rankinis 69 sąskaitų įrašas jau įskaičiuotas, papildomai įrašykite tik skirtumą.',
        ],
      },
      ru: {
        title: 'Закрытие года и налог на прибыль',
        summary: 'Проводка налога на прибыль и закрытие счетов доходов и расходов на результат года.',
        purpose: [
          'В конце года проводится налог на прибыль отчётного года (Д 6900 / К 4470), а все счета классов 5 и 6 закрываются на результат отчётного года (3411). Так результат года виден в балансе в собственном капитале.',
        ],
        steps: [
          'Откройте «Закрытие года», выберите год и ставку налога на прибыль.',
          'Если есть неоплаченные счета поставщиков в иностранной валюте, сначала просмотрите раздел «Переоценка валютных долгов» и нажмите «Провести переоценку».',
          'Проверьте прибыль до налогообложения и предлагаемый налог. Если в PLN204 вы заполняли невычитаемые расходы, льготы или перенос убытков, укажите итоговую сумму налога.',
          'При необходимости отметьте «перенести результат на 3421»: 1 января следующего года результат переносится на результат прошлых лет.',
          'Нажмите «Закрыть год». Сдав отчёты, заблокируйте период в настройках компании.',
        ],
        rules: [
          'Налог предлагается по черновику PLN204 без корректировок; итоговая сумма — ваша ответственность.',
          'Переоцениваются только счета поставщиков, созданные из полученного документа в иностранной валюте и не оплаченные до даты; курс — курс Европейского центрального банка на этот день (или ближайший предыдущий). Разница проводится на 6803 или 5803 и сторнируется на следующий день.',
          'Уже проведённый налог на счетах 69 учитывается и повторно не проводится.',
          'Отчёт о прибыли и PLN204 не видят записей закрытия, поэтому доходы и расходы закрытого года показываются как раньше.',
          'Пока период не заблокирован, закрытие можно отменить: удаляются записи закрытия, перенос на 3421 и проведённый закрытием налог.',
        ],
        mistakes: [
          'Год закрыт, а потом добавлена или изменена его проводка: страница это покажет — отмените закрытие и закройте заново.',
          'Налог проведён и вручную, и при закрытии: ручная проводка на счетах 69 уже учтена, дополнительно укажите только разницу.',
        ],
      },
      en: {
        title: 'Year-end closing and corporate income tax',
        summary: 'Posting the corporate income tax and closing the income and expense accounts to the result of the year.',
        purpose: [
          'At year end the corporate income tax of the year is posted (D 6900 / C 4470) and every class 5 and 6 account is closed to the result of the year (3411), so the balance sheet shows the result of the year in equity.',
        ],
        steps: [
          'Open "Year-end closing" and choose the year and the income tax rate.',
          'If there are unpaid supplier invoices in a foreign currency, first review "Revaluation of foreign-currency debts" and press "Post the revaluation".',
          'Check the profit before tax and the suggested tax. If you entered non-deductible expenses, reliefs or carried-forward losses in PLN204, enter the final tax amount.',
          'If needed, tick "move the result to 3421": on 1 January of the next year the result moves to the result of previous years.',
          'Press "Close the year". After filing the reports, lock the period in the company settings.',
        ],
        rules: [
          'The tax is suggested from the PLN204 draft without adjustments; the final amount is your responsibility.',
          'Only supplier invoices created from a received document in a foreign currency and unpaid on the date are revalued, at the European Central Bank rate of that day (or the closest earlier one). The difference goes to 6803 or 5803 and is reversed the next day.',
          'Tax already posted to class 69 accounts is counted and not posted again.',
          'The income statement and PLN204 do not see the closing entries, so a closed year still shows its income and expenses.',
          'While the period is not locked, the closing can be undone: the closing entries, the transfer to 3421 and the tax posted by the closing are removed.',
        ],
        mistakes: [
          'An entry of a closed year added or changed later: the page shows it; undo the closing and close again.',
          'The tax posted both manually and by the closing: a manual class 69 entry is already counted, enter only the difference.',
        ],
      },
    },
  },
  {
    slug: 'annual-statements',
    group: 'accounting',
    appHref: '/annual-statements',
    sources: ['lt-reporting-law', 'lt-mb-law', 'lt-companies-law', 'lt-civil-code', 'vas-38', 'avnt-statement-forms'],
    text: {
      lt: {
        title: 'Metinės finansinės ataskaitos registrui',
        summary: 'Balansas, pelno (nuostolių) ataskaita ir paaiškinimai oficialiomis formomis.',
        purpose: [
          'Puslapis sudaro metinių finansinių ataskaitų rinkinį iš didžiosios knygos, patikrina jį ir parengia PDF pasirašymui bei pateikimui Juridinių asmenų registrui.',
        ],
        steps: [
          'Uždarykite metus: įregistruokite pelno mokestį ir užrakinkite laikotarpį („Metų uždarymas“).',
          'Atidarykite „Metinės ataskaitos (RC)“, pasirinkite metus ir formas: 38 VAS mažajai bendrijai, IĮ ar ūkinei bendrijai arba trumpą balansą labai mažai įmonei.',
          'Peržiūrėkite patikrinimus ir sąskaitų eilutes. Permokas ir avansus priskirkite tinkamai eilutei.',
          'Įrašykite pasirašančius asmenis ir aiškinamojo rašto tekstą, išsaugokite ir peržiūrėkite PDF projektą.',
          'Kai rinkinį patvirtina narių ar akcininkų susirinkimas, įrašykite datą ir protokolą. Tada atsisiųskite PDF, pasirašykite ir pateikite registrui.',
        ],
        rules: [
          'Mažoji bendrija rinkinį patvirtina ir pateikia per 4 mėnesius nuo finansinių metų pabaigos, UAB ir AB pateikia per 5 mėnesius, kiti juridiniai asmenys, kai pateikti privalo, – per 30 dienų nuo patvirtinimo, jei įstatymas nenustato kitaip.',
          'Labai maža įmonė yra ta, kurios bent du rodikliai neviršija: turtas 450 000 €, pardavimo pajamos 900 000 €, vidutiniškai 10 darbuotojų. Kategorija keičiasi po dvejų metų iš eilės. Mažosios bendrijos į šias kategorijas neskirstomos.',
          'Suma sveikais eurais apvalinama taip, kad eilutės visada sudarytų bendrą sumą.',
          'Praėjusių metų stulpelis imamas iš patvirtintų ataskaitų, o jei jų programoje nėra – apskaičiuojamas iš knygos.',
          'Patvirtinus skaičiai nebesikeičia. Jei knyga vėliau pakeičiama, programa apie tai įspėja.',
          'Mokesčių kalendoriuje įjunkite „Metinės finansinės ataskaitos registrui“, kad matytumėte terminą ir gautumėte priminimą.',
        ],
        mistakes: [
          'Pateikti PDF su žyma „PROJEKTAS“.',
          'Nepaisyti neįprastos pusės likučių: neigiamos atsargos ar skola tiekėjui debete reiškia klaidą arba avansą.',
          'Pamiršti sutikrinti praėjusių metų stulpelį su tuo, kas jau pateikta registrui.',
        ],
        notes: [{ title: 'Ko programa nedaro', items: [
          'Rinkinio registrui nesiunčia. Registro elektroninio rinkinio (failo) reikalavimai nepatikrinti, nes rengiant šią dalį registro portalas neveikė.',
          'Mažos, vidutinės ir didelės įmonės formų (sutrumpinto ar viso balanso, pinigų srautų, nuosavo kapitalo pokyčių) ir vadovybės ataskaitos nerengia. Finansiniai metai laikomi kalendoriniais.',
          'Ar privalomas auditas, netikrina: kai jis privalomas, registras rinkinio be auditoriaus išvados nepriima.',
        ] }],
      },
      ru: {
        title: 'Годовая финансовая отчётность для регистра',
        summary: 'Баланс, отчёт о прибыли (убытках) и пояснения по официальным формам.',
        purpose: [
          'Страница составляет комплект годовой финансовой отчётности из главной книги, проверяет его и готовит PDF для подписания и подачи в Регистр юридических лиц.',
        ],
        steps: [
          'Закройте год: проведите налог на прибыль и заблокируйте период («Закрытие года»).',
          'Откройте «Годовая отчётность (RC)», выберите год и формы: 38 VAS для MB, IĮ или товарищества либо краткий баланс для очень малой компании.',
          'Просмотрите проверки и строки счетов. Переплаты и авансы отнесите к подходящей строке.',
          'Впишите подписывающих лиц и текст пояснительной записки, сохраните и просмотрите проект PDF.',
          'Когда комплект утвердит собрание участников или акционеров, впишите дату и протокол. Затем скачайте PDF, подпишите и подайте в регистр.',
        ],
        rules: [
          'MB утверждает и подаёт комплект в течение 4 месяцев после окончания финансового года, UAB и AB подают в течение 5 месяцев, другие юридические лица, если обязаны подавать, – в течение 30 дней после утверждения, если закон не устанавливает иначе.',
          'Очень малая компания – та, у которой хотя бы два показателя не превышают: активы 450 000 €, выручка 900 000 €, в среднем 10 работников. Категория меняется после двух лет подряд. MB по этим категориям не делятся.',
          'Суммы в целых евро округляются так, чтобы строки всегда складывались в итог.',
          'Колонка прошлого года берётся из утверждённой отчётности, а если её в программе нет – рассчитывается по книге.',
          'После утверждения цифры не меняются. Если книга потом изменится, программа предупредит.',
          'В налоговом календаре включите «Годовая отчётность в регистр», чтобы видеть срок и получить напоминание.',
        ],
        mistakes: [
          'Подать PDF с пометкой «PROJEKTAS».',
          'Не обращать внимания на остатки с необычной стороны: отрицательные запасы или дебетовый долг поставщику означают ошибку либо аванс.',
          'Забыть сверить колонку прошлого года с тем, что уже подано в регистр.',
        ],
        notes: [{ title: 'Чего программа не делает', items: [
          'Не отправляет комплект в регистр. Требования к электронному комплекту (файлу) регистра не проверены: при подготовке этой части портал регистра не работал.',
          'Не составляет формы малой, средней и крупной компании (сокращённый или полный баланс, движение денежных средств, изменения капитала) и отчёт руководства. Финансовый год считается календарным.',
          'Не проверяет, обязателен ли аудит: если обязателен, регистр не принимает комплект без заключения аудитора.',
        ] }],
      },
      en: {
        title: 'Annual financial statements for the register',
        summary: 'Balance sheet, income statement and notes in the official forms.',
        purpose: [
          'The page makes the set of annual financial statements from the general ledger, checks it and prepares a PDF to sign and file with the Register of Legal Entities.',
        ],
        steps: [
          'Close the year: post the corporate income tax and lock the period ("Year-end closing").',
          'Open "Annual statements (RC)", choose the year and the forms: 38 VAS for an MB, a sole proprietorship or a partnership, or the short balance sheet for a very small company.',
          'Review the checks and the lines of the accounts. Move overpayments and prepayments to the right line.',
          'Enter the signatories and the text of the notes, save and look through the draft PDF.',
          'When the meeting of members or shareholders approves the set, enter the date and the minutes. Then download the PDF, sign it and file it with the register.',
        ],
        rules: [
          'An MB approves and files the set within 4 months of the end of the financial year, UAB and AB companies file within 5 months, other legal entities that must file do so within 30 days of the approval unless a law says otherwise.',
          'A very small company is one with at least two of these not exceeded: assets EUR 450,000, sales revenue EUR 900,000, 10 employees on average. The category changes after two years in a row. MBs are not divided into these categories.',
          'Whole euro amounts are rounded so that the lines always add up to the total.',
          'The previous year column comes from the approved statements or, if the program has none, is calculated from the ledger.',
          'After the approval the figures do not change. If the ledger is changed later, the program warns.',
          'Switch on "Annual statements to the register" in the tax calendar to see the deadline and get a reminder.',
        ],
        mistakes: [
          'Filing a PDF with the "PROJEKTAS" (draft) mark.',
          'Ignoring balances on an unusual side: negative stock or a debit balance of a supplier means an error or a prepayment.',
          'Forgetting to compare the previous year column with what is already filed with the register.',
        ],
        notes: [{ title: 'What the program does not do', items: [
          'It does not send the set to the register. The requirements for the electronic set (file) of the register are not checked, because the portal of the register was down when this part was made.',
          'It does not make the forms of small, medium and large companies (abridged or full balance sheet, cash flows, changes in equity) or the management report. The financial year is taken as the calendar year.',
          'It does not check whether an audit is mandatory: if it is, the register does not accept the set without the auditor\'s report.',
        ] }],
      },
    },
  },
  {
    slug: 'chart-of-accounts',
    group: 'accounting',
    appHref: '/accounts',
    sources: ['lt-business-accounting-standards', 'lt-financial-accounting-law'],
    text: {
      lt: {
        title: 'Sąskaitų planas',
        summary: 'Sąskaitų kodai ir pavadinimai, naudojami įrašuose.',
        purpose: ['Sąskaitų planas – kodų ir pavadinimų sąrašas. Jis naudojamas didžiojoje knygoje, ataskaitose ir pirkimo debeto sąskaitos pasirinkimui.'],
        steps: [
          'Atidarykite „Sąskaitų planas“.',
          'Pridėkite sąskaitą: unikalų kodą ir pavadinimą.',
          'Pervadinkite ar ištrinkite tik tas sąskaitas, kurios nenaudojamos įrašuose.',
        ],
        rules: [
          'Kodas ir pavadinimas privalomi, kodas turi būti unikalus.',
          'Sąskaitų planas bendras visoms įmonėms šioje programos instaliacijoje.',
          'Programa nebando atkurti įrašų, jei sąskaita ištrinama ar pakeičiamas jos kodas – ištrynus naudojamą sąskaitą, įrašai lieka su senu kodu be pavadinimo.',
          'Numatytosios sąskaitos 2410, 4430, 2444, 4492, 5001, 6118, 2710, 6304, 4480, 4481, 4482 turi likti plane.',
        ],
        mistakes: [
          'Ištrinama ar perkoduojama programos naudojama sąskaita.',
          'Kuriama sąskaita su kodu ne savoje klasėje – ataskaitose ji bus sugrupuota netinkamai.',
        ],
      },
      ru: {
        title: 'План счетов',
        summary: 'Коды и названия счетов, используемые в проводках.',
        purpose: ['План счетов — список кодов и названий. Он используется в главной книге, отчётах и при выборе дебетового счёта покупки.'],
        steps: [
          'Откройте «План счетов».',
          'Добавьте счёт: уникальный код и название.',
          'Переименовывайте или удаляйте только счета, которые не используются в проводках.',
        ],
        rules: [
          'Код и название обязательны, код должен быть уникальным.',
          'План счетов общий для всех компаний в этой установке программы.',
          'Программа не перестраивает проводки при удалении счёта или изменении его кода — после удаления используемого счёта проводки остаются со старым кодом без названия.',
          'Счета по умолчанию 2410, 4430, 2444, 4492, 5001, 6118, 2710, 6304, 4480, 4481, 4482 должны оставаться в плане.',
        ],
        mistakes: [
          'Удаление или перекодирование счёта, который использует программа.',
          'Создание счёта с кодом не в своём классе — в отчётах он будет сгруппирован неверно.',
        ],
      },
      en: {
        title: 'Chart of accounts',
        summary: 'Account codes and names used in entries.',
        purpose: ['The chart of accounts is a list of codes and names. It is used in the general ledger, in reports and to choose a purchase debit account.'],
        steps: [
          'Open "Chart of accounts".',
          'Add an account: a unique code and a name.',
          'Rename or delete only accounts not used in entries.',
        ],
        rules: [
          'Code and name are required; the code must be unique.',
          'The chart of accounts is shared by all companies in this installation.',
          'The application does not rebuild entries when an account is deleted or recoded: entries of a deleted account keep the old code without a name.',
          'The default accounts 2410, 4430, 2444, 4492, 5001, 6118, 2710, 6304, 4480, 4481, 4482 must stay in the chart.',
        ],
        mistakes: [
          'Deleting or recoding an account the application uses.',
          'Creating an account with a code outside its class: reports will group it wrongly.',
        ],
      },
    },
  },
  {
    slug: 'reconciliation',
    group: 'accounting',
    appHref: '/reconciliation',
    sources: ['lt-financial-accounting-law'],
    text: {
      lt: {
        title: 'Tarpusavio skolų suderinimo aktai',
        summary: 'Atsiskaitymų su kontrahentu suderinimo aktas tam tikrai datai.',
        purpose: ['Suderinimo aktas surenka su kontrahentu susijusius pardavimus, pirkimus ir banko operacijas iki pasirinktos datos ir parodo likutį, kurį galima pateikti kontrahentui patvirtinti.'],
        steps: [
          'Atidarykite „Suderinimo aktai“.',
          'Pasirinkite kontrahentą ir datą.',
          'Peržiūrėkite dokumentų sąrašą ir likutį, atspausdinkite arba išsaugokite PDF per naršyklę ir išsiųskite kontrahentui patys.',
        ],
        rules: [
          'Įtraukiami aktyvios įmonės dokumentai iki datos imtinai, susieti su kontrahentu pagal ID, kodą arba pavadinimą.',
          'Aktas nesiunčiamas automatiškai ir neįrašomas kaip dokumentas.',
        ],
        mistakes: ['Kontrahentas užregistruotas keliais skirtingais pavadinimais ar kodais – dalis dokumentų į aktą gali nepatekti.'],
      },
      ru: {
        title: 'Акты сверки взаиморасчётов',
        summary: 'Акт сверки расчётов с контрагентом на дату.',
        purpose: ['Акт сверки собирает продажи, покупки и банковские операции по контрагенту до выбранной даты и показывает сальдо, которое можно отправить контрагенту на подтверждение.'],
        steps: [
          'Откройте «Акты сверки».',
          'Выберите контрагента и дату.',
          'Проверьте список документов и сальдо, распечатайте или сохраните PDF через браузер и отправьте контрагенту сами.',
        ],
        rules: [
          'Включаются документы активной компании до даты включительно, связанные с контрагентом по ID, коду или названию.',
          'Акт не отправляется автоматически и не сохраняется как документ.',
        ],
        mistakes: ['Контрагент заведён под разными названиями или кодами — часть документов может не попасть в акт.'],
      },
      en: {
        title: 'Reconciliation statements',
        summary: 'A statement of account with a counterparty as of a date.',
        purpose: ['A reconciliation statement collects the sales, purchases and bank transactions with a counterparty up to a chosen date and shows the balance to send to the counterparty for confirmation.'],
        steps: [
          'Open "Reconciliation statements".',
          'Choose the counterparty and the date.',
          'Review the documents and the balance, print or save as PDF from the browser and send it to the counterparty yourself.',
        ],
        rules: [
          'Documents of the active company up to and including the date are included, matched to the counterparty by id, code or name.',
          'The statement is not sent automatically and is not stored as a document.',
        ],
        mistakes: ['A counterparty registered under several names or codes: some documents may be missing from the statement.'],
      },
    },
  },
  {
    slug: 'payroll',
    group: 'accounting',
    appHref: '/payrolls',
    sources: ['lt-pit-law', 'sodra', 'vmi-eds'],
    text: {
      lt: {
        title: 'Darbo užmokestis',
        summary: 'Mėnesio darbo užmokesčio žiniaraščiai ir jų įrašai didžiojoje knygoje.',
        purpose: ['Modulis saugo mėnesio žiniaraštį: darbuotojus, priskaičiuotą (bruto) ir išmokamą (neto) atlyginimą, GPM, darbuotojo ir darbdavio Sodros įmokas, ir sukuria įrašus didžiojoje knygoje.'],
        steps: [
          'Atidarykite „Darbo užmokestis“ ir sukurkite žiniaraštį metams ir mėnesiui (1–12).',
          'Pridėkite darbuotojus ir įveskite bruto sumą. Forma pasiūlo apytikslį skaičiavimą: GPM 20 %, darbuotojo Sodra 19,5 %, darbdavio Sodra 1,77 %.',
          'Patikrinkite ir, jei reikia, pataisykite GPM, Sodros ir neto sumas pagal faktinį skaičiavimą (NPD, tarifų pokyčiai, lubos ir kt.).',
          'Išsaugokite.',
        ],
        rules: [
          'Metai ir mėnuo privalomi; žiniaraščio data – paskutinė mėnesio diena.',
          'Įrašai: D 6304 su kreditu 4480, 4481 ir 4482, įskaitant darbdavio įmokas.',
          'Šios paprastos formos procentai yra supaprastintas pasiūlymas; skaičiavimui pagal taisyklių registrą (NPD, progresiniai GPM tarifai, „Sodros“ lubos) naudokite puslapį „Darbo užmokesčio skaičiavimas“ (/payroll).',
          'Programa paruošia GPM313 ir GPM312 juodraščius bei SAM / 1-SD / 2-SD failus, bet nepateikia jų VMI ar „Sodrai“ automatiškai.',
          'Uždarytame laikotarpyje žiniaraščių keisti negalima.',
        ],
        mistakes: [
          'Pasiūlytos sumos naudojamos be patikrinimo – jos gali skirtis nuo teisingų.',
          'Mažosios bendrijos nario ar vadovo išmokos registruojamos kaip darbo užmokestis – jų apmokestinimas kitoks.',
        ],
      },
      ru: {
        title: 'Заработная плата',
        summary: 'Месячные ведомости зарплаты и их проводки в главной книге.',
        purpose: ['Модуль хранит месячную ведомость: работников, начисленную (брутто) и выплачиваемую (нетто) зарплату, GPM, взносы Sodra работника и работодателя, и создаёт проводки в главной книге.'],
        steps: [
          'Откройте «Заработная плата» и создайте ведомость за год и месяц (1–12).',
          'Добавьте работников и введите сумму брутто. Форма предлагает приблизительный расчёт: GPM 20 %, Sodra работника 19,5 %, Sodra работодателя 1,77 %.',
          'Проверьте и при необходимости исправьте GPM, Sodra и нетто по фактическому расчёту (NPD, изменения ставок, потолки и т. д.).',
          'Сохраните.',
        ],
        rules: [
          'Год и месяц обязательны; дата ведомости — последний день месяца.',
          'Проводки: Д 6304 с кредитом 4480, 4481 и 4482, включая взносы работодателя.',
          'Проценты в этой простой форме — упрощённое предложение; для расчёта по реестру правил (NPD, прогрессивные ставки GPM, потолки Sodra) используйте страницу «Расчёт зарплаты» (/payroll).',
          'Программа готовит черновики GPM313 и GPM312 и файлы SAM / 1-SD / 2-SD, но не подаёт их в VMI или Sodra автоматически.',
          'В закрытом периоде ведомости изменять нельзя.',
        ],
        mistakes: [
          'Использование предложенных сумм без проверки — они могут отличаться от правильных.',
          'Выплаты члену малого товарищества (MB) или руководителю оформляются как зарплата — их налогообложение иное.',
        ],
      },
      en: {
        title: 'Payroll',
        summary: 'Monthly payroll sheets and their general ledger entries.',
        purpose: ['The module stores a monthly sheet: employees, gross and net pay, personal income tax (GPM) and employee and employer Sodra contributions, and posts entries to the general ledger.'],
        steps: [
          'Open "Payroll" and create a sheet for a year and month (1–12).',
          'Add employees and enter the gross amount. The form suggests an approximate calculation: GPM 20 %, employee Sodra 19.5 %, employer Sodra 1.77 %.',
          'Check and, if needed, correct GPM, Sodra and net amounts according to the actual calculation (tax-exempt amount NPD, rate changes, caps, etc.).',
          'Save.',
        ],
        rules: [
          'Year and month are required; the payroll date is the last day of the month.',
          'Entries: D 6304 against C 4480, 4481 and 4482, including employer contributions.',
          'The percentages in this simple form are a simplified suggestion; for calculations using the rules registry (NPD, progressive GPM rates, Sodra caps) use the "Payroll calculation" page (/payroll).',
          'The application prepares GPM313 and GPM312 drafts and SAM / 1-SD / 2-SD files, but does not submit them to VMI or Sodra automatically.',
          'Payroll sheets in a locked period cannot be changed.',
        ],
        mistakes: [
          'Using the suggested amounts without checking: they can differ from the correct ones.',
          'Recording payments to a small partnership (MB) member or manager as salary: their taxation is different.',
        ],
      },
    },
  },
];
