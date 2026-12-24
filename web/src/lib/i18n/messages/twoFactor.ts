import type { Namespace } from './types';

const rows: [string, string, string, string][] = [
  ['title', 'Dviejų veiksnių prisijungimas', 'Двухфакторный вход', 'Two-factor sign-in'],
  ['on', 'įjungtas', 'включён', 'on'],
  ['off', 'išjungtas', 'выключен', 'off'],
  ['intro', 'Prisijungiant, be slaptažodžio, prašoma vienkartinio kodo iš telefono programėlės (pvz., „Google Authenticator“, „Microsoft Authenticator“ ar kitos TOTP programėlės).', 'При входе, кроме пароля, запрашивается одноразовый код из приложения на телефоне (например, Google Authenticator, Microsoft Authenticator или другого приложения TOTP).', 'Besides the password, signing in asks for a one-time code from a phone app (for example Google Authenticator, Microsoft Authenticator or another TOTP app).'],
  ['left', 'Liko atkūrimo kodų: {n}.', 'Осталось резервных кодов: {n}.', 'Recovery codes left: {n}.'],
  ['enable', 'Įjungti', 'Включить', 'Turn on'],
  ['disable', 'Išjungti', 'Выключить', 'Turn off'],
  ['newCodes', 'Nauji atkūrimo kodai', 'Новые резервные коды', 'New recovery codes'],
  ['next', 'Tęsti', 'Продолжить', 'Continue'],
  ['confirm', 'Patvirtinti ir įjungti', 'Подтвердить и включить', 'Confirm and turn on'],
  ['ask_start', 'Įveskite savo slaptažodį.', 'Введите свой пароль.', 'Enter your password.'],
  ['ask_codes', 'Seni atkūrimo kodai nustos galioti. Įveskite slaptažodį ir kodą.', 'Старые резервные коды перестанут действовать. Введите пароль и код.', 'The old recovery codes will stop working. Enter the password and a code.'],
  ['ask_disable', 'Prisijungti vėl pakaks vien slaptažodžio. Įveskite slaptažodį ir kodą.', 'Для входа снова будет достаточно одного пароля. Введите пароль и код.', 'The password alone will be enough to sign in again. Enter the password and a code.'],
  ['scan', 'Nuskaitykite QR kodą programėle telefone ir įveskite jos rodomą 6 skaitmenų kodą.', 'Отсканируйте QR-код приложением на телефоне и введите показанный им код из 6 цифр.', 'Scan the QR code with the app on your phone and enter the 6-digit code it shows.'],
  ['qr', 'QR kodas programėlei', 'QR-код для приложения', 'QR code for the app'],
  ['manual', 'Nepavyksta nuskaityti? Įveskite raktą ranka:', 'Не получается отсканировать? Введите ключ вручную:', 'Cannot scan it? Enter the key by hand:'],
  ['appCode', 'Kodas iš programėlės', 'Код из приложения', 'Code from the app'],
  ['anyCode', 'Kodas iš programėlės arba atkūrimo kodas', 'Код из приложения или резервный код', 'Code from the app or a recovery code'],
  ['codesTitle', 'Išsaugokite atkūrimo kodus', 'Сохраните резервные коды', 'Save the recovery codes'],
  ['codesHint', 'Jie rodomi tik dabar. Kiekvienu kodu galima prisijungti vieną kartą, jei neteksite telefono. Laikykite juos ne tame pačiame telefone.', 'Они показываются только сейчас. Каждым кодом можно войти один раз, если вы потеряете телефон. Храните их не в том же телефоне.', 'They are shown only now. Each code signs you in once if you lose the phone. Keep them somewhere other than that phone.'],
  ['download', 'Atsisiųsti (.txt)', 'Скачать (.txt)', 'Download (.txt)'],
  ['saved', 'Išsaugojau', 'Я сохранил(а)', 'I saved them'],
  // sign-in page
  ['loginHint', 'Įveskite kodą iš programėlės telefone. Neturite telefono – įveskite atkūrimo kodą.', 'Введите код из приложения на телефоне. Нет телефона – введите резервный код.', 'Enter the code from the app on your phone. No phone? Enter a recovery code.'],
  ['back', 'Grįžti', 'Назад', 'Back'],
  // users page
  ['badge', '2 veiksniai', '2 фактора', '2 factors'],
  ['reset', 'Išjungti 2 veiksnius', 'Выключить 2 фактора', 'Turn off 2 factors'],
  ['resetConfirm', 'Išjungti dviejų veiksnių prisijungimą naudotojui {name}? Darykite tai tik įsitikinę, kad to prašo pats naudotojas. Jo sesijos bus baigtos.', 'Выключить двухфакторный вход для {name}? Делайте это, только убедившись, что просит сам пользователь. Его сессии завершатся.', 'Turn off two-factor sign-in for {name}? Do it only when you are sure the user is the one asking. Their sessions will end.'],
];

const build = (i: number) => Object.fromEntries(rows.map(r => [r[0], r[i]]));
const twoFactor: Namespace = { lt: build(1), ru: build(2), en: build(3) };
export default twoFactor;
