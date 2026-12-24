import type { Namespace } from './types';

// Settings -> API: access to external systems. [key, lt, ru, en]
const rows: [string, string, string, string][] = [
  ['title', 'Prijungimai', 'Подключения', 'Connections'],
  ['subtitle', 'Ryšys su kitomis sistemomis: dokumentų atpažinimas, bankas, VMI ir Sodra. Slaptažodžiai saugomi užšifruoti ir niekada nerodomi.', 'Связь с другими системами: распознавание документов, банк, VMI и Sodra. Пароли хранятся в зашифрованном виде и никогда не показываются.', 'Links to other systems: document recognition, bank, VMI and Sodra. Passwords are stored encrypted and never shown.'],
  ['vmiIntro', 'Deklaracijų siuntimas į VMI per EDS žiniatinklio paslaugą. EDS atsidarykite „Nustatymai“ → „Mano duomenys“, pažymėkite, kad naudosite žiniatinklio paslaugą, ir susikurkite duomenų perdavimo vardą bei slaptažodį. Išsiųstą deklaraciją per 3 dienas patvirtinkite EDS.', 'Отправка деклараций в VMI через веб-службу EDS. В EDS откройте «Nustatymai» → «Mano duomenys», отметьте использование веб-службы и создайте имя и пароль для передачи данных. Отправленную декларацию подтвердите в EDS в течение 3 дней.', 'Sending declarations to VMI through the EDS web service. In EDS open "Nustatymai" → "Mano duomenys", tick the use of the web service and create the data-transfer user name and password. Confirm a sent declaration in EDS within 3 days.'],
  ['vmiUsername', 'Duomenų perdavimo vartotojo vardas', 'Имя пользователя для передачи данных', 'Data-transfer user name'],
  ['sodraIntro', 'Pranešimų siuntimas į Sodrą per EDAS tinklinę sąsają. EDAS atsidarykite „Naudotojo nustatymai“, pažymėkite pranešimų teikimą per tinklinę sąsają ir susigeneruokite slaptažodį. Išsiųstas pranešimas EDAS bus ruošinys: jį ten pasirašote ir pateikiate.', 'Отправка уведомлений в Sodra через сетевой интерфейс EDAS. В EDAS откройте «Naudotojo nustatymai», отметьте подачу через сетевой интерфейс и сгенерируйте пароль. Отправленное уведомление станет черновиком в EDAS: там вы его подписываете и подаёте.', 'Sending notices to Sodra through the EDAS web interface service. In EDAS open "Naudotojo nustatymai", tick submission through the web service and generate a password. A sent notice becomes a draft in EDAS: you sign and submit it there.'],
  ['sodraUsername', 'Prisijungimo vardas (EDAS jis vadinamas API vartotoju)', 'Имя для подключения (в EDAS оно называется пользователь API)', 'Connection user name (EDAS calls it the API user)'],
  ['rcTitle', 'Registrų centras', 'Центр регистров', 'Centre of Registers'],
  ['unavailable', 'Prijungimas dar negalimas', 'Подключение пока невозможно', 'Connecting is not possible yet'],
  ['rcBody', 'Registrų centras metinių finansinių ataskaitų teikimui programinės sąsajos nesuteikia, todėl ataskaitą reikia įkelti rankiniu būdu Registrų centro e. paslaugose.', 'Центр регистров не предоставляет программного интерфейса для подачи годовой финансовой отчётности, поэтому отчёт нужно загрузить вручную в электронных услугах Центра регистров.', 'The Centre of Registers offers no programming interface for annual financial statements, so the report has to be uploaded by hand in the Centre of Registers e-services.'],
  ['password', 'Slaptažodis', 'Пароль', 'Password'],
  ['secretStored', 'Slaptažodis išsaugotas', 'Пароль сохранён', 'Password stored'],
  ['secretKept', 'Išsaugotas; palikite tuščią, jei nekeičiate', 'Сохранён; оставьте пустым, если не меняете', 'Stored; leave empty to keep it'],
  ['environment', 'Siuntimas', 'Отправка', 'Sending'],
  ['envTest', 'Išjungtas – niekas nesiunčiama', 'Выключена – ничего не отправляется', 'Off – nothing is sent'],
  ['envProduction', 'Įjungtas – siunčiama į tikrą sistemą', 'Включена – отправка в настоящую систему', 'On – files go to the real system'],
  ['status', 'Būsena', 'Состояние', 'Status'],
  ['statusNOT_CONNECTED', 'Nenustatyta', 'Не настроено', 'Not set up'],
  ['statusCONFIGURED', 'Įvesta, dar nepatikrinta', 'Введено, ещё не проверено', 'Entered, not checked yet'],
  ['statusCONNECTED', 'Veikia', 'Работает', 'Working'],
  ['save', 'Išsaugoti', 'Сохранить', 'Save'],
  ['saving', 'Saugoma…', 'Сохранение…', 'Saving…'],
  ['saved', 'Išsaugota', 'Сохранено', 'Saved'],
  ['remove', 'Pašalinti prieigą', 'Удалить доступ', 'Remove access'],
  ['removed', 'Prieiga pašalinta', 'Доступ удалён', 'Access removed'],
  ['check', 'Tikrinti prisijungimą', 'Проверить подключение', 'Check the connection'],
  ['checkOk', 'Prisijungti pavyko', 'Подключение работает', 'The connection works'],
  ['checkFailed', 'Prisijungti nepavyko: {error}', 'Подключиться не удалось: {error}', 'Could not connect: {error}'],
  ['lastChecked', 'Paskutinis patikrinimas: {at}', 'Последняя проверка: {at}', 'Last checked: {at}'],
  ['lastError', 'Paskutinė klaida: {error}', 'Последняя ошибка: {error}', 'Last error: {error}'],
  ['baseTitle', 'Programos adresas', 'Адрес программы', 'Application address'],
  ['baseIntro', 'Adresas, kuriuo atidarote šią programą (pvz., https://apskaita.example.lt). Reikalingas nuorodoms laiškuose ir banko prijungimui.', 'Адрес, по которому вы открываете эту программу (например, https://apskaita.example.lt). Нужен для ссылок в письмах и подключения банка.', 'The address at which you open this program (for example https://apskaita.example.lt). Needed for links in letters and for connecting the bank.'],
  ['baseLabel', 'Adresas', 'Адрес', 'Address'],
  ['baseEffective', 'Šiuo metu naudojamas: {url}', 'Сейчас используется: {url}', 'Currently used: {url}'],
  ['baseNone', 'nenurodytas', 'не указан', 'not set'],
  ['baseAdminOnly', 'Adresą gali keisti tik administratorius.', 'Адрес может менять только администратор.', 'Only an administrator can change the address.'],
];

const build = (i: number) => Object.fromEntries(rows.map(r => [r[0], r[i]]));
const api: Namespace = { lt: build(1), ru: build(2), en: build(3) };
export default api;
