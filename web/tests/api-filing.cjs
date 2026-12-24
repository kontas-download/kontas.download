const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-apifiling-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
process.env.SMTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.INTERNAL_BRIDGE_KEY = 'k'.repeat(40);
delete process.env.APP_BASE_URL;
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
const company = fixture.prepare("INSERT INTO Company (id, name, code, email, vatCode, currencyCode, isDefault, createdAt, updatedAt) VALUES (?, ?, ?, 'info@pavyzdys.test', ?, 'EUR', 0, datetime('now'), datetime('now'))");
company.run(1, 'UAB Pavyzdys', '300000000', '');
company.run(2, 'UAB Kita', '300000001', '');
fixture.close();
const sent = [];
const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'nodemailer') return { createTransport: () => ({ close() {}, sendMail: async m => { sent.push(m); return { accepted: [m.to], rejected: [], messageId: '<' + sent.length + '@test>' }; } }) };
  if (name === 'next/headers') return { cookies: async () => ({ get: () => undefined }) };
  if (name === 'next/navigation') return { redirect: url => { throw new Error('redirect:' + url); } };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, resolveJsonModule: true } }).outputText, filename);
const { getDb } = require('../src/lib/db.ts');
const api = require('../src/lib/api-access.ts');
const filing = require('../src/lib/filing/index.ts');
const cal = require('../src/lib/tax-calendar.ts');
const auto = require('../src/lib/automation.ts');
const { saveMailSettings } = require('../src/lib/company-mail.ts');
const pkg = require('../src/lib/company-package.ts');
const db = getDb();

test('credentials: password is encrypted, never returned, kept on partial update and cleared on request', () => {
  assert.deepEqual(api.listCredentials(db, 1).map(c => [c.provider, c.status, c.hasSecret]), [['VMI_EDS', 'NOT_CONNECTED', false], ['SODRA_EDAS', 'NOT_CONNECTED', false]]);
  const saved = api.saveCredential(db, 1, 'VMI_EDS', { username: ' edsuser ', password: 'Slaptas-123', environment: 'PRODUCTION' });
  assert.deepEqual([saved.username, saved.hasSecret, saved.environment, saved.status], ['edsuser', true, 'PRODUCTION', 'CONFIGURED']);
  assert.ok(!JSON.stringify(saved).includes('Slaptas-123'));
  assert.ok(!('secretEncrypted' in saved) && !('password' in saved));
  const stored = db.prepare('SELECT secretEncrypted FROM CompanyApiCredential WHERE companyId=1 AND provider=?').get('VMI_EDS').secretEncrypted;
  assert.ok(stored && !stored.includes('Slaptas-123'));
  // Changing only the environment keeps the secret.
  const kept = api.saveCredential(db, 1, 'VMI_EDS', { environment: 'TEST' });
  assert.deepEqual([kept.hasSecret, kept.environment, kept.username], [true, 'TEST', 'edsuser']);
  assert.equal(db.prepare('SELECT secretEncrypted FROM CompanyApiCredential WHERE companyId=1 AND provider=?').get('VMI_EDS').secretEncrypted, stored);
  // Per company.
  assert.equal(api.listCredentials(db, 2)[0].hasSecret, false);
  assert.equal(api.connectionStatus(db, 1, 'VMI_EDS'), 'CONFIGURED');
  assert.equal(api.connectionStatus(db, 2, 'VMI_EDS'), 'NOT_CONNECTED');
  const cleared = api.saveCredential(db, 1, 'VMI_EDS', { clearSecret: true });
  assert.deepEqual([cleared.hasSecret, cleared.status], [false, 'NOT_CONNECTED']);
  api.saveCredential(db, 1, 'SODRA_EDAS', { username: 'api', password: 'x' });
  assert.equal(api.clearCredential(db, 1, 'SODRA_EDAS').hasSecret, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM CompanyApiCredential WHERE companyId=1 AND provider=?').get('SODRA_EDAS').n, 0);
  assert.throws(() => api.saveCredential(db, 1, 'RC', { username: 'a' }), /Nežinomas/);
  assert.throws(() => api.saveCredential(db, 1, 'VMI_EDS', { environment: 'LIVE' }), /aplinka/);
});

test('provider mapping: forms go to their system', () => {
  const id = code => filing.providerForForm(code)?.id;
  for (const code of ['FR0600', 'FR0564', 'GPM313', 'GPM312', 'PLN204']) assert.equal(id(code), 'VMI_EDS', code);
  for (const code of ['SAM', '1-SD']) assert.equal(id(code), 'SODRA_EDAS', code);
  assert.equal(id('FS'), 'RC');
  assert.equal(id('ISAF'), undefined); // i.MAS, not EDS
  assert.equal(id('UNKNOWN'), undefined);
  assert.equal(filing.PROVIDERS.VMI_EDS.supports('GPM313'), true);
  assert.equal(filing.PROVIDERS.RC.supports('GPM313'), false);
  assert.equal(filing.PROVIDERS.RC.status(db, 1), 'NOT_CONNECTED');
});

const entry = { code: 'GPM313', periodEnd: '2026-01-31' };
const eds = inner => async () => ({ status: 200, text: '<soap:Envelope xmlns:soap="x"><soap:Body>' + inner + '</soap:Body></soap:Envelope>' });
const never = async () => { throw new Error('must not be called'); };
const access = (provider, environment = 'PRODUCTION') => api.saveCredential(db, 1, provider, { username: 'user&1', password: 'Slaptas<1>', environment });

test('nothing is sent without access data, while sending is off, or with a wrong period', async () => {
  db.prepare("INSERT OR REPLACE INTO CompanyObligation(companyId,code,enabled,period) VALUES(1,'GPM313',1,NULL)").run();
  db.prepare("INSERT INTO Payroll(companyId,year,month,sumWithVat,createdAt) VALUES(1,2026,1,1000,datetime('now'))").run();
  api.clearCredential(db, 1, 'VMI_EDS');
  await assert.rejects(() => filing.submitFiling(db, 1, 7, entry, false, { post: never }), /neįvesti/);
  access('VMI_EDS', 'TEST');
  assert.equal(api.accessReady(db, 1, 'VMI_EDS'), false);
  await assert.rejects(() => filing.submitFiling(db, 1, 7, entry, false, { post: never }), /išjungtas/);
  access('VMI_EDS');
  assert.equal(api.accessReady(db, 1, 'VMI_EDS'), true);
  await assert.rejects(() => filing.submitFiling(db, 1, 7, { code: 'GPM313', periodEnd: '2026-01-15' }, false, { post: never }), /nerast/);
  await assert.rejects(() => filing.checkFiling(db, 1, 7, entry, { post: never }), /dar nesiųstas/);
  assert.equal(filing.listAttempts(db, 1, entry).length, 0);
  assert.throws(() => filing.filingEntry('GPM313', '2026-02-31'), /data/);
  assert.throws(() => filing.filingEntry('1-SD', '2026-01-31'), /duomenys/);
  assert.throws(() => filing.filingEntry('XX', '2026-01-31'), /prievolė/);
});

test('EDS: the request follows the specification and a refusal keeps the code of VMI', async () => {
  let sent;
  const refuse = async (url, headers, body) => { sent = { url, headers, body }; return (await eds('<SubmitFileResponse><SubmitFileResult><Result>false</Result><ErrorCode>302_BAD_PERSON_LEGAL_CODE</ErrorCode><Message>Vartotojas neturi teisės</Message><FileId>00000000-0000-0000-0000-000000000000</FileId></SubmitFileResult></SubmitFileResponse>')()); };
  const r = await filing.submitFiling(db, 1, 7, entry, false, { post: refuse });
  assert.deepEqual([r.result, r.ref, r.detail], ['ERROR', null, '302_BAD_PERSON_LEGAL_CODE: Vartotojas neturi teisės']);
  assert.equal(sent.url, 'https://deklaravimas.vmi.lt/EDSWebServiceUploadFile/EDSWebServiceUploadFile.asmx');
  assert.equal(sent.headers.SOAPAction, '"http://vmi.lt/EDSUploadFile.wsdl/SubmitFile"');
  assert.match(sent.body, /<UserName>user&amp;1<\/UserName><Password>Slaptas&lt;1&gt;<\/Password><PersonCode>300000000<\/PersonCode>/);
  assert.match(sent.body, /<FileName>GPM313_2026-01-01_2026-01-31\.ffdata<\/FileName>/);
  assert.match(Buffer.from(/<File>([^<]+)</.exec(sent.body)[1], 'base64').toString('utf8'), /^<\?xml/);
  const [a] = filing.listAttempts(db, 1, entry);
  assert.deepEqual([a.provider, a.action, a.result, a.actorId], ['VMI_EDS', 'SUBMIT', 'ERROR', 7]);
  assert.ok(!JSON.stringify(filing.listAttempts(db, 1, entry)).includes('Slaptas'));
  assert.equal(filing.localizeFiling(a.message, 'ru'), 'EDS не принял файл. Ответ: 302_BAD_PERSON_LEGAL_CODE: Vartotojas neturi teisės');
});

const accepted = eds('<SubmitFileResponse><SubmitFileResult><Result>true</Result><Message>Patvirtinti iki 2026-02-13</Message><FileId>0a0a0a0a-1111-4222-8333-444444444444</FileId></SubmitFileResult></SubmitFileResponse>');
test('EDS: a refused file may be sent again, a sent one only on confirmation, a running one not at all', async () => {
  let release; const gate = new Promise(r => { release = r; });
  const slow = filing.submitFiling(db, 1, 7, entry, false, { post: async () => { await gate; return accepted(); } });
  await assert.rejects(() => filing.submitFiling(db, 1, 7, entry, true, { post: never }), /jau siunčiamas/);
  release();
  const r = await slow;
  assert.deepEqual([r.result, r.ref], ['SUBMITTED', '0a0a0a0a-1111-4222-8333-444444444444']);
  assert.match(r.message, /dar nepateikta/);
  await assert.rejects(() => filing.submitFiling(db, 1, 7, entry, false, { post: never }), /jau buvo siųstas/);
  assert.equal((await filing.submitFiling(db, 1, 7, entry, true, { post: accepted })).result, 'SUBMITTED');
});

test('EDS: a broken connection is unclear, a refused connection sent nothing', async () => {
  const lost = await filing.submitFiling(db, 1, 7, entry, true, { post: async () => { throw new TypeError('fetch failed'); } });
  assert.deepEqual([lost.result, lost.ref], ['UNKNOWN', null]);
  await assert.rejects(() => filing.submitFiling(db, 1, 7, entry, false, { post: never }), /jau buvo siųstas/);
  const html = await filing.submitFiling(db, 1, 7, entry, true, { post: async () => ({ status: 502, text: '<html>Bad gateway</html>' }) });
  assert.equal(html.result, 'UNKNOWN');
  const closed = await filing.submitFiling(db, 1, 7, entry, true, { post: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } });
  assert.equal(closed.result, 'ERROR');
});

test('EDS: the state of the last sent file', async () => {
  const state = (file, declaration) => eds('<CheckFileStateResponse><CheckFileStateResult><Result>true</Result><FileStateData><UserConfirmedCode>39001010000</UserConfirmedCode><FileConfirmStateCode>' + file + '</FileConfirmStateCode><FileStateName>F</FileStateName></FileStateData>' + (declaration ? '<DeclatationStateData><DeclarationStateName>D</DeclarationStateName><DeclarationStateCode>' + declaration + '</DeclarationStateCode></DeclatationStateData>' : '') + '</CheckFileStateResult></CheckFileStateResponse>');
  const check = async (f, d) => (await filing.checkFiling(db, 1, 7, entry, { post: state(f, d) })).result;
  assert.deepEqual([await check(20), await check(10, 10), await check(10, 21), await check(10, 22), await check(10, 102), await check(30), await check(40)], ['SUBMITTED', 'SUBMITTED', 'ACCEPTED', 'ACCEPTED', 'REJECTED', 'REJECTED', 'REJECTED']);
  assert.equal((await filing.checkFiling(db, 1, 7, entry, { post: eds('<ErrorCode>612_NO_FILE_FOUND</ErrorCode><Result>false</Result>') })).result, 'ERROR');
  assert.ok(!JSON.stringify(filing.listAttempts(db, 1, entry)).includes('39001010000'), 'the personal code of the confirming person is not stored');
});

test('checking the access: EDS "file not found" and a Sodra form list mean the password works', async () => {
  const bad = await filing.testAccess(db, 1, 'VMI_EDS', { post: eds('<Result>false</Result><ErrorCode>605_AUTHENTICATION_FAIL_BAD_PASSWORD</ErrorCode><Message>neteisingas slaptažodis</Message>') });
  assert.deepEqual([bad.status, /605/.test(bad.lastError)], ['CONFIGURED', true]);
  const good = await filing.testAccess(db, 1, 'VMI_EDS', { post: eds('<Result>false</Result><ErrorCode>612_NO_FILE_FOUND</ErrorCode>') });
  assert.deepEqual([good.status, good.lastError], ['CONNECTED', null]);
  access('SODRA_EDAS');
  // The answer Sodra really gave to an unknown user name on 2026-12-24.
  const fault = '<soap:Fault><soap:Reason><soap:Text xml:lang="en">Fault occurred while processing.</soap:Text></soap:Reason><soap:Detail><ns2:dataServiceFault xmlns:ns2="t"><errorType>DATA</errorType><errorCode>WSDATA-1</errorCode><errorMsg>Nerastas naudotojas</errorMsg></ns2:dataServiceFault></soap:Detail></soap:Fault>';
  assert.equal((await filing.testAccess(db, 1, 'SODRA_EDAS', { post: eds(fault) })).lastError, 'WSDATA-1: Nerastas naudotojas');
  assert.equal((await filing.testAccess(db, 1, 'SODRA_EDAS', { post: eds('<ns2:getPossibleDocumentsResponse><getPossibleDocumentsResult/></ns2:getPossibleDocumentsResponse>') })).status, 'CONNECTED');
  assert.equal((await filing.testAccess(db, 1, 'SODRA_EDAS', { post: async () => { throw new Error('x'); } })).status, 'CONFIGURED');
  await assert.rejects(() => filing.testAccess(db, 1, 'RC', { post: never }), /Nežinomas/);
});

test('EDAS: an unsigned draft with a link of Sodra only, and the states of a document', async () => {
  const edas = filing.PROVIDERS.SODRA_EDAS, a = { username: 'u', password: 'p&' }, doc = { name: 'SAM_2026-01.ffdata', content: '\uFEFF<x>ąž</x>', description: '', personCode: '' };
  let body = '';
  const reply = url => async (_, headers, b) => { body = b; assert.match(headers['Content-Type'], /soap\+xml/); return eds('<t:uploadEdasDraftResponse><uploadEdasDraftResult><signingURL>' + url + '</signingURL><docUID>U-1</docUID></uploadEdasDraftResult></t:uploadEdasDraftResponse>')(); };
  const r = await edas.submit(a, doc, reply('https://draudejai.sodra.lt/x?a=1&amp;amp;b=2'));
  assert.deepEqual([r.result, r.ref, r.link], ['SUBMITTED', 'U-1', 'https://draudejai.sodra.lt/x?a=1&b=2']);
  assert.match(body, /<fileName>SAM_2026-01\.ffdata<\/fileName><document>/);
  assert.match(body, /#PasswordText">p&amp;<\/wsse:Password>/);
  assert.equal(Buffer.from(/<document>([^<]+)</.exec(body)[1], 'base64').toString('utf8'), '<x>ąž</x>', 'UTF-8 without BOM');
  for (const url of ['https://sodra.lt.example.com/x', 'http://draudejai.sodra.lt/x', 'javascript:alert(1)']) assert.equal((await edas.submit(a, doc, reply(url))).link, null, url);
  const state = code => edas.checkStatus(a, 'U-1', eds('<docStatus>' + code + '</docStatus><docStatusDescription>x</docStatusDescription>'));
  assert.deepEqual([(await state('DRF')).result, (await state('PRC')).result, (await state('FNS')).result, (await state('ERR')).result, (await state('ZZZ')).result], ['SUBMITTED', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'ERROR']);
  assert.equal((await filing.PROVIDERS.RC.submit(a, doc, never)).result, 'NOT_IMPLEMENTED');
});

test('application address: saved setting first, APP_BASE_URL fallback, validated', async () => {
  assert.equal(api.appBaseUrl(db), '');
  process.env.APP_BASE_URL = 'https://env.example.test/';
  assert.equal(api.appBaseUrl(db), 'https://env.example.test');
  assert.equal(api.saveBaseUrl(db, ' https://apskaita.example.lt/ '), 'https://apskaita.example.lt');
  assert.equal(api.appBaseUrl(db), 'https://apskaita.example.lt');
  assert.throws(() => api.saveBaseUrl(db, 'javascript:alert(1)'), /adresas/);
  assert.throws(() => api.saveBaseUrl(db, 'not a url'), /adresas/);
  // The reminder link uses the saved setting.
  saveMailSettings(1, { host: 'smtp.example.test', port: 587, secure: false, sender: 'info@pavyzdys.test', username: 'u', password: 'p', enabled: true });
  const settings = { ...auto.getAutomationSettings(db, 1), taxEnabled: true, notifyEmail: 'owner@pavyzdys.test', taxDaysBefore: 5 };
  const today = '2026-02-12';
  const first = await auto.runTax(db, 1, settings, today);
  assert.ok(first.length >= 1);
  assert.match(String(sent[0].text || sent[0].html || ''), /https:\/\/apskaita\.example\.lt\/tax-calendar\?focus=GPM313:2026-01-31/);
  // Without the setting the environment variable is used.
  api.saveBaseUrl(db, '');
  db.prepare('DELETE FROM AutomationSent WHERE companyId=1').run();
  await auto.runTax(db, 1, settings, today);
  assert.match(String(sent[1].text || sent[1].html || ''), /https:\/\/env\.example\.test\/tax-calendar\?focus=GPM313:2026-01-31/);
  delete process.env.APP_BASE_URL;
});

test('company export includes submissions, omits credentials and the attempt log, and restores submissions', () => {
  api.saveCredential(db, 1, 'VMI_EDS', { username: 'edsuser', password: 'Slaptas-123' });
  cal.markObligationDone(db, 1, 'GPM313', '2026-01-31', { submittedDate: '2026-02-10', registrationNo: 'R-5', note: 'EDS' }, '2026-02-12', 99);
  const exported = JSON.parse(JSON.stringify(pkg.exportCompany(db, 1)));
  assert.deepEqual(exported.data.obligationSubmissions.map(r => [r.code, r.periodEnd, r.submittedDate, r.registrationNo]), [['GPM313', '2026-01-31', '2026-02-10', 'R-5']]);
  const text = JSON.stringify(exported);
  assert.ok(!text.includes('Slaptas-123') && !text.includes('edsuser'));
  assert.ok(!('credentials' in exported.data) && !('filingAttempts' in exported.data));
  const result = pkg.importCompanyPackage(db, exported, { commit: true, name: 'UAB Kopija', allowDuplicateCode: true });
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  const copy = db.prepare("SELECT * FROM ObligationSubmission WHERE companyId=?").all(result.companyId);
  assert.deepEqual(copy.map(r => [r.code, r.periodEnd, r.submittedDate, r.registrationNo]), [['GPM313', '2026-01-31', '2026-02-10', 'R-5']]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM CompanyApiCredential WHERE companyId=?').get(result.companyId).n, 0);
});
