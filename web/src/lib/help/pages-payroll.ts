import type { HelpPage } from './types';

export const payrollPages: HelpPage[] = [
  {
    slug: 'payroll-runs',
    group: 'accounting',
    appHref: '/payroll',
    sources: ['lt-pit-law', 'sodra'],
    text: {
      lt: {
        title: 'Darbo užmokesčio skaičiavimas (laikinas)',
        summary: 'Darbuotojai, mėnesio DU skaičiavimas pagal taisyklių registrą, rankiniai pakeitimai su priežastimi ir registravimas apskaitoje.',
        purpose: [
          'Skiltyje „DU skaičiavimas“ vedami darbuotojai ir kuriamas kiekvieno mėnesio skaičiavimas: NPD, GPM, Sodros įmokos (darbuotojo ir darbdavio) imami iš taisyklių registro to mėnesio datai.',
          'Kiekvienoje eilutėje rodoma apskaičiuota ir galutinė reikšmė. Buhalteris gali pakeisti bruto sumą arba bet kurią sumą ranka; paskutinis žodis lieka jam, o pakeitimas su priežastimi įrašomas į pakeitimų žurnalą.',
        ],
        steps: [
          'Pridėkite darbuotojus (bruto atlyginimas, sutarties rūšis, ar taikomas NPD, kaupimas pensijai, darbo pradžia ir pabaiga).',
          'Pasirinkite metus ir mėnesį ir sukurkite mėnesio skaičiavimą; į jį įtraukiami tą mėnesį dirbantys aktyvūs darbuotojai.',
          'Peržiūrėkite eilutes; prireikus pakeiskite bruto arba pasirinkite „Keisti rankiniu būdu“, įveskite sumą ir privalomą priežastį. Tuščia suma grąžina apskaičiuotą reikšmę.',
          'Pažymėkite skaičiavimą patikrintu ir užregistruokite apskaitoje: sukuriami DU žurnalo įrašai. Registravimą galima atšaukti, jei laikotarpis neuždarytas.',
        ],
        rules: [
          'Skaičiavimas laikinas: kol buhalteris nepatikrino taisyklių ir sumų, rezultatų nenaudokite deklaracijoms (GPM, Sodros pranešimams).',
          'Pakeitus darbuotoją, bruto ar taisykles, patikros žyma panaikinama ir skaičiavimą reikia pažymėti patikrintu iš naujo.',
          'Užregistruoto skaičiavimo keisti negalima: pirmiausia atšaukite registravimą nurodydami priežastį.',
          'Metinės sumos (NPD, įmokų lubos) skaičiuojamos pagal ankstesnių užregistruotų tų metų mėnesių duomenis.',
        ],
        mistakes: [
          'Nepamirškite perskaičiuoti skaičiavimo pakeitus darbuotojo nustatymus: sumos savaime neatnaujinamos.',
          'Rankinis pakeitimas be teisinio pagrindo ar paaiškinimo apsunkina patikrą; priežastį rašykite aiškiai.',
        ],
      },
      ru: {
        title: 'Расчёт зарплаты (временный)',
        summary: 'Сотрудники, ежемесячный расчёт зарплаты по реестру правил, ручные изменения с причиной и проведение в учёте.',
        purpose: [
          'В разделе «Расчёт зарплаты» ведутся сотрудники и создаётся расчёт за каждый месяц: НПД, GPM и взносы Sodra (работника и работодателя) берутся из реестра правил на дату месяца.',
          'В каждой строке показаны расчётное и итоговое значения. Бухгалтер может изменить брутто или любую сумму вручную; последнее слово остаётся за ним, а изменение с причиной записывается в журнал изменений.',
        ],
        steps: [
          'Добавьте сотрудников (оклад брутто, вид договора, применяется ли НПД, накопление на пенсию, начало и окончание работы).',
          'Выберите год и месяц и создайте расчёт; в него попадают активные сотрудники, работающие в этом месяце.',
          'Проверьте строки; при необходимости измените брутто или выберите «Изменить вручную», введите сумму и обязательную причину. Пустая сумма возвращает расчётное значение.',
          'Отметьте расчёт проверенным и проведите в учёте: создаются записи журнала по зарплате. Проведение можно отменить, если период не закрыт.',
        ],
        rules: [
          'Расчёт временный: пока бухгалтер не проверил правила и суммы, не используйте результаты для деклараций (GPM, сообщения Sodra).',
          'После изменения сотрудника, брутто или правил отметка о проверке снимается, и расчёт нужно отметить проверенным заново.',
          'Проведённый расчёт изменить нельзя: сначала отмените проведение, указав причину.',
          'Годовые суммы (НПД, потолок взносов) считаются по данным ранее проведённых месяцев этого года.',
        ],
        mistakes: [
          'Не забудьте пересчитать расчёт после изменения настроек сотрудника: суммы сами не обновляются.',
          'Ручное изменение без основания или пояснения усложняет проверку; пишите причину ясно.',
        ],
      },
      en: {
        title: 'Payroll calculation (provisional)',
        summary: 'Employees, the monthly payroll calculated from the rules registry, manual changes with a reason, and posting to the ledger.',
        purpose: [
          'The "Payroll calculation" section keeps the employees and creates a calculation for each month: NPD, income tax (GPM) and Sodra contributions (employee and employer) come from the rules registry for the date of the month.',
          'Every line shows the computed and the final value. The accountant can change the gross pay or any amount by hand; the accountant has the last word, and the change with its reason is written to the change log.',
        ],
        steps: [
          'Add the employees (gross salary, contract type, whether NPD applies, pension accumulation, start and end of employment).',
          'Choose the year and month and create the monthly run; it includes the active employees who work in that month.',
          'Review the lines; if needed change the gross pay or choose "Override", enter the amount and the mandatory reason. An empty amount restores the computed value.',
          'Mark the run as verified and post it to the ledger: the payroll journal entries are created. Posting can be undone while the period is not closed.',
        ],
        rules: [
          'The calculation is provisional: until the accountant has verified the rules and amounts, do not use the results for declarations (GPM, Sodra notices).',
          'Changing an employee, the gross pay or the rules clears the verification mark; the run must be marked as verified again.',
          'A posted run cannot be changed: unpost it first and state the reason.',
          'Annual amounts (NPD, contribution ceiling) are computed from the earlier posted months of the same year.',
        ],
        mistakes: [
          'Remember to recalculate the run after changing an employee setting: amounts do not refresh by themselves.',
          'A manual change without a basis or explanation makes verification harder; write the reason clearly.',
        ],
      },
    },
  },
  {
    slug: 'vacations',
    group: 'accounting',
    appHref: '/vacations',
    sources: ['sodra', 'lt-business-accounting-standards'],
    text: {
      lt: {
        title: 'Atostogos ir atostoginių kaupiniai',
        summary: 'Atostogų likučiai, atostoginiai ir kaupiniai (4485).',
        purpose: [
          'Programa veda darbuotojų atostogų registrą, apskaičiuoja atostoginius pagal vidutinį dienos darbo užmokestį ir atostoginių kaupinius – įsipareigojimą už nepanaudotas atostogas.',
        ],
        steps: [
          'Skirtuke „Darbuotojų likučiai“ patikrinkite atostogų dienas per metus (20 d. d. penkių dienų savaitei) ir, jei apskaitą pradedate ne nuo darbo pradžios, įveskite nepanaudotų dienų likutį ir jo datą.',
          'Skirtuke „Atostogos“ pasirinkite darbuotoją ir laikotarpį: programa parodo darbo dienas, vidutinį dienos DU ir atostoginius. Patikrinkite ir spauskite „Įrašyti“.',
          'Atostoginius įtraukite į to mėnesio DU skaičiavimą.',
          'Laikotarpio pabaigoje skirtuke „Kaupiniai“ pasirinkite datą ir spauskite „Įregistruoti kaupinius“.',
        ],
        rules: [
          'Vidutinis dienos DU = trijų ankstesnių kalendorinių mėnesių bruto DU / tų mėnesių darbo dienos (be švenčių). Laikoma, kad darbuotojas dirbo visas darbo dienas – darbo laiko apskaitos programa neveda; kitu atveju vidutinį dienos DU įveskite ranka.',
          'Nepanaudotos dienos = likutis + metinės dienos proporcingai kalendorinėms dienoms − panaudotos kasmetinės atostogos.',
          'Kaupiniai = nepanaudotos dienos × vidutinis dienos DU × (1 + darbdavio Sodros įmokų tarifas). Įregistruojamas tik skirtumas nuo 4485 likučio: D 6304 / K 4485 arba atvirkščiai.',
          'Tarifai imami iš taisyklių registro ir yra preliminarūs, kol buhalteris jų nepatikrina.',
        ],
        mistakes: [
          'Nėra darbo pradžios datos ar likučio – nepanaudotos dienos neskaičiuojamos.',
          'Atostoginiai įrašyti registre, bet neįtraukti į DU skaičiavimą – jie neišmokami ir nepatenka į apskaitą.',
        ],
      },
      ru: {
        title: 'Отпуска и резерв отпусков',
        summary: 'Остатки отпусков, отпускные и резерв (4485).',
        purpose: [
          'Программа ведёт реестр отпусков сотрудников, рассчитывает отпускные по среднему дневному заработку и резерв отпусков — обязательство за неиспользованный отпуск.',
        ],
        steps: [
          'На вкладке «Остатки сотрудников» проверьте число дней отпуска в год (20 раб. дн. при пятидневке) и, если учёт начинается не с начала работы, введите остаток неиспользованных дней и его дату.',
          'На вкладке «Отпуска» выберите сотрудника и период: программа покажет рабочие дни, средний дневной заработок и отпускные. Проверьте и нажмите «Записать».',
          'Включите отпускные в расчёт зарплаты этого месяца.',
          'В конце периода на вкладке «Резерв» выберите дату и нажмите «Провести резерв».',
        ],
        rules: [
          'Средний дневной заработок = брутто за три предыдущих календарных месяца / рабочие дни этих месяцев (без праздников). Считается, что сотрудник отработал все рабочие дни — табель программа не ведёт; иначе введите средний дневной вручную.',
          'Неиспользованные дни = остаток + годовые дни пропорционально календарным дням − использованный ежегодный отпуск.',
          'Резерв = неиспользованные дни × средний дневной × (1 + ставка взносов Sodra работодателя). Проводится только разница с остатком 4485: Д 6304 / К 4485 или наоборот.',
          'Ставки берутся из реестра правил и предварительны, пока бухгалтер их не проверит.',
        ],
        mistakes: [
          'Нет даты начала работы или остатка — неиспользованные дни не считаются.',
          'Отпускные записаны в реестре, но не включены в расчёт зарплаты — они не выплачиваются и не попадают в учёт.',
        ],
      },
      en: {
        title: 'Leave and vacation reserve',
        summary: 'Leave balances, vacation pay and the reserve (4485).',
        purpose: [
          'The program keeps the employees\' leave register, calculates vacation pay from average daily earnings and the vacation reserve, the liability for unused leave.',
        ],
        steps: [
          'In "Employee balances" check the leave days a year (20 working days for a five-day week) and, if the books do not start at the start of employment, enter the unused days and their date.',
          'In "Leave" choose the employee and period: the program shows the working days, average daily pay and vacation pay. Check and press "Add".',
          'Include the vacation pay in that month\'s payroll.',
          'At the end of the period, in "Reserve" choose the date and press "Post the reserve".',
        ],
        rules: [
          'Average daily pay = gross pay of the three previous calendar months / working days of those months (holidays excluded). Full-time work is assumed, as the program keeps no timesheet; otherwise enter the average daily pay by hand.',
          'Unused days = balance + yearly days pro rata to calendar days − annual leave taken.',
          'Reserve = unused days × average daily pay × (1 + employer Sodra rate). Only the difference from the 4485 balance is posted: D 6304 / C 4485 or the reverse.',
          'Rates come from the rules registry and stay provisional until the accountant checks them.',
        ],
        mistakes: [
          'No start date or balance: unused days are not calculated.',
          'Vacation pay recorded in the register but not added to the payroll is neither paid nor booked.',
        ],
      },
    },
  },
  {
    slug: 'vehicles',
    group: 'accounting',
    appHref: '/vehicles',
    sources: ['vmi-deductions-17', 'lt-cit-law'],
    text: {
      lt: {
        title: 'Automobiliai: kelionės lapai ir degalai',
        summary: 'Kelionės, odometras, degalų normos ir mėnesio sunaudojimo ataskaita.',
        purpose: [
          'Programa veda automobilių keliones ir įpiltus degalus, palygina sunaudojimą su įmonės patvirtinta norma ir parengia mėnesio kelionės lapą su degalų sunaudojimo ataskaita pasirašymui.',
        ],
        steps: [
          'Pridėkite automobilį: valstybinį numerį, degalų rūšį, odometrą ir likutį bake apskaitos pradžioje, normą ir įsakymo numerį.',
          'Įrašykite keliones: datą, vairuotoją, maršrutą, tikslą ir odometrą. Asmenines keliones pažymėkite.',
          'Pridėkite įpiltus degalus: pasirinkite pirkimą ir įveskite kiekį. Viena sąskaita (pvz., degalų kortelės) gali būti padalyta keliems pylimams ir automobiliams.',
          'Mėnesio pabaigoje įveskite išmatuotą likutį bake (jei matuojate) ir atsispausdinkite „Kelionės lapą (PDF)“.',
        ],
        rules: [
          'VMI: leidžiamiems atskaitymams priskiriamas tik faktiškai įmonės veiklai sunaudotas kiekis, neviršijantis nustatytos normos. Dokumentą įmonė pasirenka pati (sunaudojimo ataskaita, nurašymo aktas) – jį pasirašo atsakingi asmenys; kelionės lapas nėra vienintelis galimas dokumentas.',
          'Pagal normą = kelionių km × tą dieną galiojusi norma / 100. Faktiškai = likutis pradžioje + įpilta − išmatuotas likutis pabaigoje. Be matavimo sunaudojimas laikomas lygiu normai.',
          'Odometro reikšmės negali persidengti; tarpai tarp kelionių rodomi kaip km be įrašo.',
          'Sumos skaičiuojamos vidutine mėnesio degalų kaina.',
          'Programa čia nieko neregistruoja didžiojoje knygoje: degalai jau apskaityti pirkimu.',
        ],
        mistakes: [
          'Viršyta norma ar asmeninės kelionės sąnaudų ir mokesčių automatiškai nekoreguoja – tai įvertina buhalteris.',
          'Hibridui su dviem degalų rūšimis skaičiuojama tik viena pasirinkta rūšis.',
        ],
      },
      ru: {
        title: 'Автомобили: путевые листы и топливо',
        summary: 'Поездки, одометр, нормы топлива и месячный отчёт о расходе.',
        purpose: [
          'Программа ведёт поездки и заправки, сравнивает расход с нормой, утверждённой компанией, и готовит месячный путевой лист с отчётом о расходе топлива на подпись.',
        ],
        steps: [
          'Добавьте автомобиль: гос. номер, вид топлива, одометр и остаток в баке на начало учёта, норму и номер приказа.',
          'Записывайте поездки: дату, водителя, маршрут, цель и одометр. Личные поездки отмечайте.',
          'Добавьте заправки: выберите покупку и введите количество. Один счёт (например, по топливной карте) можно разделить на несколько заправок и автомобилей.',
          'В конце месяца введите измеренный остаток в баке (если измеряете) и распечатайте «Путевой лист (PDF)».',
        ],
        rules: [
          'VMI: к разрешённым вычетам относится только количество, фактически израсходованное для деятельности и не выше установленной нормы. Документ компания выбирает сама (отчёт о расходе, акт списания) — его подписывают ответственные лица; путевой лист не единственный возможный документ.',
          'По норме = км поездок × норма, действовавшая в этот день / 100. Фактически = остаток в начале + залито − измеренный остаток в конце. Без измерения расход принимается равным норме.',
          'Значения одометра не могут пересекаться; промежутки между поездками показываются как км без записи.',
          'Суммы считаются по средней цене топлива за месяц.',
          'Здесь программа ничего не проводит в главной книге: топливо уже учтено покупкой.',
        ],
        mistakes: [
          'Превышение нормы и личные поездки не меняют расходы и налоги автоматически — это оценивает бухгалтер.',
          'Для гибрида с двумя видами топлива считается только один выбранный вид.',
        ],
      },
      en: {
        title: 'Vehicles: trip sheets and fuel',
        summary: 'Trips, odometer, fuel norms and the monthly consumption report.',
        purpose: [
          'The program keeps vehicle trips and fuel fills, compares the consumption with the norm approved by the company and makes the monthly trip sheet with the fuel report for signing.',
        ],
        steps: [
          'Add a vehicle: plate number, fuel, odometer and tank balance at the start of the records, the norm and the order number.',
          'Enter trips: date, driver, route, purpose and odometer. Mark private trips.',
          'Add fills: choose the purchase and enter the quantity. One invoice (e.g. of a fuel card) can be split between several fills and vehicles.',
          'At the month end enter the measured tank balance (if you measure it) and print the "Trip sheet (PDF)".',
        ],
        rules: [
          'VMI: only the quantity actually used for the business and not above the set norm is deductible. The company chooses the document itself (consumption report, write-off act), signed by the responsible persons; a trip sheet is not the only possible document.',
          'By the norm = km of the trips × the norm valid on the day / 100. Actual = balance at the start + filled − measured balance at the end. Without a measurement the consumption is taken at the norm.',
          'Odometer values cannot overlap; gaps between trips are shown as km without an entry.',
          'Amounts use the average fuel price of the month.',
          'Nothing is posted to the general ledger here: fuel is already booked by its purchase.',
        ],
        mistakes: [
          'Consumption above the norm and private trips do not change expenses or taxes automatically: the accountant decides.',
          'For a hybrid with two fuels only the one chosen fuel is calculated.',
        ],
      },
    },
  },
  {
    slug: 'business-trips',
    group: 'accounting',
    appHref: '/business-trips',
    sources: ['lt-per-diem-resolution', 'lt-pit-law', 'lt-financial-accounting-law'],
    text: {
      lt: {
        title: 'Komandiruotės, dienpinigiai ir avansinės apyskaitos',
        summary: 'Komandiruotės registras, dienpinigių skaičiavimas ir avansinė apyskaita.',
        purpose: [
          'Programa veda komandiruočių registrą, apskaičiuoja dienpinigius ir sudaro avansinę apyskaitą: kiek avanso asmeniui išmokėta, kiek jis išleido savo lėšomis ir kiek priklauso dienpinigių. Likutis rodo, kiek asmuo turi grąžinti arba kiek įmonė turi kompensuoti.',
        ],
        steps: [
          'Spauskite „Nauja komandiruotė“: pasirinkite darbuotoją (arba įrašykite kitą asmenį), šalies kodą, vietą, įsakymo numerį, datas ir dienpinigių dydį per dieną.',
          'Jei pirmoji ar paskutinė diena trumpesnė nei 4 valandos, nurodykite tokių dienų skaičių. Jei dienpinigiai skaičiuojami kitaip, įveskite sumą ranka.',
          'Kelionės išlaidas (bilietai, viešbutis, kuras) įveskite kaip pirkimus su „Kas sumokėjo“ – asmuo; avansą išmokėkite banko mokėjimu į asmens sąskaitą (2445…).',
          'Atidarykite komandiruotę ir priskirkite siūlomus pirkimus bei banko mokėjimus (rodomi ±30 dienų nuo kelionės).',
          'Pasirinkite apyskaitos datą, dienpinigių sąnaudų sąskaitą ir spauskite „Įregistruoti apyskaitą“. Likutį grąžinkite arba kompensuokite banko mokėjimu.',
        ],
        rules: [
          'Dienpinigių dydį nustato įmonė, bet ne didesnį nei Vyriausybės nutarimu Nr. 526 nustatytas didžiausias dydis. Programa šalių dydžių neveda – juos patikrina buhalteris.',
          'Dienpinigiai = kalendorinės komandiruotės dienos × dydis; diena, trumpesnė nei 4 valandos, skaičiuojama 20 % dydžiu. Nuo 2026-10-01 už vienos dienos komandiruotę Lietuvoje dienpinigiai nemokami.',
          'Registruojant apyskaitą dienpinigiai įrašomi D sąnaudų sąskaita (6…) / K asmens sąskaita. Pirkimai ir banko mokėjimai jau apskaityti savo dokumentais, todėl antrą kartą neregistruojami.',
          'Likutis = avansai − asmens apmokėtos išlaidos − dienpinigiai. Įmonės kortele apmokėtos išlaidos rodomos atskirai ir į likutį neįskaičiuojamos.',
          'Įregistruotos apyskaitos keisti negalima: pirmiausia atšaukite registravimą (jei laikotarpis neužrakintas).',
        ],
        mistakes: [
          'Dienpinigiai neįtraukiami į DU skaičiavimą ir GPM deklaracijas automatiškai: neapmokestinamą dalį ir GPM312 eilutę (kodas 05) tikrina buhalteris.',
          'Pirkimas įvestas kaip apmokėtas įmonės – jis nepatenka į asmens sąskaitą ir likučio nemažina.',
        ],
      },
      ru: {
        title: 'Командировки, суточные и авансовые отчёты',
        summary: 'Реестр командировок, расчёт суточных и авансовый отчёт.',
        purpose: [
          'Программа ведёт реестр командировок, рассчитывает суточные и составляет авансовый отчёт: сколько аванса выдано лицу, сколько оно потратило из своих средств и сколько положено суточных. Остаток показывает, сколько лицо должно вернуть или сколько компания должна возместить.',
        ],
        steps: [
          'Нажмите «Новая командировка»: выберите сотрудника (или впишите другое лицо), код страны, место, номер приказа, даты и размер суточных в день.',
          'Если первый или последний день короче 4 часов, укажите число таких дней. Если суточные считаются иначе, введите сумму вручную.',
          'Расходы поездки (билеты, гостиница, топливо) вводите как покупки с «Кто оплатил» – лицо; аванс выдайте банковским платежом на счёт лица (2445…).',
          'Откройте командировку и отнесите к ней предложенные покупки и банковские платежи (показываются ±30 дней от поездки).',
          'Выберите дату отчёта, счёт расходов на суточные и нажмите «Провести отчёт». Остаток верните или возместите банковским платежом.',
        ],
        rules: [
          'Размер суточных устанавливает компания, но не выше максимального размера по постановлению Правительства № 526. Программа не ведёт размеры по странам — их проверяет бухгалтер.',
          'Суточные = календарные дни командировки × размер; день короче 4 часов считается по 20 % размера. С 2026-10-01 за однодневную командировку по Литве суточные не выплачиваются.',
          'При проведении отчёта суточные записываются Д счёт расходов (6…) / К счёт лица. Покупки и банковские платежи уже учтены своими документами, поэтому повторно не проводятся.',
          'Остаток = авансы − расходы, оплаченные лицом − суточные. Расходы, оплаченные картой компании, показываются отдельно и в остаток не входят.',
          'Проведённый отчёт изменить нельзя: сначала отмените проведение (если период не заблокирован).',
        ],
        mistakes: [
          'Суточные не включаются автоматически в расчёт зарплаты и декларации GPM: необлагаемую часть и строку GPM312 (код 05) проверяет бухгалтер.',
          'Покупка введена как оплаченная компанией — она не попадает на счёт лица и не уменьшает остаток.',
        ],
      },
      en: {
        title: 'Business trips, per diems and advance reports',
        summary: 'Trip register, per diem calculation and the advance report.',
        purpose: [
          'The program keeps the register of business trips, calculates per diems and makes the advance report: the advance paid to the person, what they spent from own money and the per diems due. The balance shows what the person returns or what the company reimburses.',
        ],
        steps: [
          'Press "New trip": choose the employee (or type another person), country code, destination, order number, dates and the per diem a day.',
          'If the first or last day is shorter than 4 hours, enter how many such days there are. If per diems are calculated otherwise, enter the amount by hand.',
          'Enter trip expenses (tickets, hotel, fuel) as purchases with "Paid by" a person; pay the advance by a bank payment to the person account (2445…).',
          'Open the trip and link the suggested purchases and bank payments (shown ±30 days around the trip).',
          'Choose the report date and the per diem expense account and press "Post the report". Settle the balance with a bank payment.',
        ],
        rules: [
          'The company sets the per diem, not above the maximum of Government resolution No. 526. The program keeps no country rates: the accountant checks them.',
          'Per diems = calendar days of the trip × rate; a day shorter than 4 hours counts at 20 %. From 2026-10-01 a one-day trip in Lithuania gets no per diem.',
          'Posting the report books the per diems D expense account (6…) / C person account. Purchases and bank payments are already booked by their own documents and are not posted again.',
          'Balance = advances − expenses paid by the person − per diems. Costs paid with the company card are shown separately and do not count.',
          'A posted report cannot change: undo the posting first (if the period is not locked).',
        ],
        mistakes: [
          'Per diems are not added to the payroll or the income tax returns automatically: the accountant checks the tax-free part and the GPM312 line (code 05).',
          'A purchase entered as paid by the company does not reach the person account and does not reduce the balance.',
        ],
      },
    },
  },
  {
    slug: 'sodra-notices',
    group: 'accounting',
    appHref: '/sodra',
    sources: ['sodra-notices', 'sodra'],
    text: {
      lt: {
        title: 'Sodros pranešimai SAM, 1-SD ir 2-SD',
        summary: 'Pranešimų failų paruošimas įkelti į EDAS.',
        purpose: ['Programa sudaro .ffdata failus: SAM – kas mėnesį apie darbuotojų pajamas ir įmokas, 1-SD – priimant darbuotoją, 2-SD – atleidžiant. Failą galima išsiųsti į EDAS kaip ruošinį arba įkelti patiems; pasirašote ir pateikiate jį EDAS.'],
        steps: [
          'Skiltyje „Sodros pranešimai“ užpildykite draudėjo duomenis: vadovą ir pranešimą užpildžiusį asmenį.',
          'SAM: užregistruokite mėnesio DU skaičiavimą, pasirinkite mėnesį, peržiūrėkite eilutes bei pastabas ir atsisiųskite failą. SAM galima įjungti ir mokesčių kalendoriuje.',
          '1-SD: darbuotojo kortelėje nurodykite darbo pradžią, tada spauskite „Pildyti duomenis“ ir įveskite profesijos kodą bei darbo sutarties rūšį.',
          '2-SD: kortelėje nurodykite darbo pabaigą, sukurkite paskutinio mėnesio DU skaičiavimą, pasirinkite atleidimo pagrindą ir išeitinės išmokos mėnesių skaičių.',
          'Spauskite „Siųsti į Sodra EDAS“ (siuntimas įjungiamas Nustatymai → API) arba įkelkite failą į EDAS patys. EDAS patikrinkite, pasirašykite ir pateikite.',
        ],
        rules: [
          'Terminai: SAM – iki kito mėnesio 15 d.; 1-SD – ne vėliau kaip prieš vieną darbo dieną iki darbo pradžios; 2-SD – ne vėliau kaip kitą darbo dieną po darbo pabaigos.',
          'Bendras tarifas yra darbuotojo ir darbdavio įmokų tarifų suma iš DU skaičiavimo, o įmokos – pajamos, padaugintos iš šio tarifo.',
          'Tą mėnesį atleistas darbuotojas į SAM neįtraukiamas: jo paskutinio mėnesio pajamos nurodomos 2-SD.',
          '1-SD ir 2-SD siūlomi, kai darbo pradžia ar pabaiga yra ateityje arba ne senesnė kaip 90 dienų.',
          'Raudona pastaba reiškia, kad trūksta duomenų ir failas nesudaromas; geltonas pastabas patikrinkite prieš pateikdami.',
        ],
        mistakes: [
          'Programa nerengia SAM3SDP priedo, tikslinamojo SAM, 9-SD, 12-SD ir LDU pranešimų: juos pildykite EDAS.',
          'Kai viršytos metinės įmokų lubos, darbuotojas į failą neįtraukiamas. Įmokų nuo minimaliosios bazės programa neskaičiuoja.',
          'Vardas ir pavardė iš kortelės atskiriami automatiškai: jei tvarka kortelėje kita, įveskite juos atskirai.',
        ],
      },
      ru: {
        title: 'Уведомления Sodra SAM, 1-SD и 2-SD',
        summary: 'Подготовка файлов уведомлений для загрузки в EDAS.',
        purpose: ['Программа формирует файлы .ffdata: SAM – ежемесячно о доходах и взносах сотрудников, 1-SD – при приёме сотрудника, 2-SD – при увольнении. Файл можно отправить в EDAS как черновик или загрузить самостоятельно; подписываете и подаёте вы его в EDAS.'],
        steps: [
          'В разделе «Уведомления Sodra» заполните данные страхователя: руководителя и того, кто заполнил уведомление.',
          'SAM: проведите расчёт зарплаты за месяц, выберите месяц, просмотрите строки и замечания и скачайте файл. SAM можно включить и в налоговом календаре.',
          '1-SD: в карточке сотрудника укажите начало работы, затем нажмите «Заполнить данные» и введите код профессии и вид трудового договора.',
          '2-SD: в карточке укажите конец работы, создайте расчёт зарплаты за последний месяц, выберите основание увольнения и число месяцев выходного пособия.',
          'Нажмите «Отправить в Sodra EDAS» (отправка включается в Настройки → API) или загрузите файл в EDAS сами. В EDAS проверьте, подпишите и подайте.',
        ],
        rules: [
          'Сроки: SAM – до 15 числа следующего месяца; 1-SD – не позднее чем за один рабочий день до начала работы; 2-SD – не позднее следующего рабочего дня после окончания работы.',
          'Общий тариф – сумма тарифов взносов работника и работодателя из расчёта зарплаты, а взносы – доход, умноженный на этот тариф.',
          'Сотрудник, уволенный в этом месяце, в SAM не включается: его доход за последний месяц указывается в 2-SD.',
          '1-SD и 2-SD предлагаются, если начало или конец работы в будущем или не старше 90 дней.',
          'Красное замечание означает, что не хватает данных и файл не формируется; жёлтые замечания проверьте перед подачей.',
        ],
        mistakes: [
          'Программа не готовит приложение SAM3SDP, уточняющий SAM, 9-SD, 12-SD и LDU: заполняйте их в EDAS.',
          'Если превышен годовой потолок взносов, сотрудник в файл не включается. Взносы с минимальной базы программа не считает.',
          'Имя и фамилия из карточки разделяются автоматически: если порядок в карточке другой, введите их отдельно.',
        ],
      },
      en: {
        title: 'Sodra notices SAM, 1-SD and 2-SD',
        summary: 'Preparing the notice files for upload to EDAS.',
        purpose: ['The program makes .ffdata files: SAM – monthly, on the income and contributions of employees, 1-SD – when an employee is hired, 2-SD – when they leave. The file can be sent to EDAS as a draft or uploaded by hand; you sign and submit it in EDAS.'],
        steps: [
          'In "Sodra notices" fill in the insurer details: the manager and the preparer.',
          'SAM: post the payroll run of the month, choose the month, review the rows and remarks and download the file. SAM can also be switched on in the tax calendar.',
          '1-SD: enter the work start on the employee card, then press "Fill in details" and enter the occupation code and the contract type.',
          '2-SD: enter the work end on the card, create the payroll run of the last month, choose the ground of dismissal and the months of severance pay.',
          'Press "Send to Sodra EDAS" (sending is switched on in Settings → API) or upload the file to EDAS yourself. Check, sign and submit it in EDAS.',
        ],
        rules: [
          'Deadlines: SAM – by the 15th of the next month; 1-SD – at least one working day before the work starts; 2-SD – no later than the working day after the employment ends.',
          'The total rate is the sum of the employee and employer contribution rates of the payroll run; the contributions are the income times this rate.',
          'An employee who left this month is not in SAM: the income of the last month goes to the 2-SD.',
          '1-SD and 2-SD are offered when the work start or end is in the future or not older than 90 days.',
          'A red remark means that data is missing and no file is made; check the yellow remarks before submitting.',
        ],
        mistakes: [
          'The program does not prepare the SAM3SDP annex, a corrected SAM, 9-SD, 12-SD or LDU: fill them in in EDAS.',
          'When the annual contribution ceiling is exceeded, the employee is not in the file. The program does not calculate contributions from the minimum base.',
          'The given name and surname are split automatically from the card: if the order on the card differs, enter them separately.',
        ],
      },
    },
  },
];
