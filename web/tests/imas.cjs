const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const { startImas, issue, pem, errorsAnswer } = require('./helpers/imas-stub.cjs');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-imas-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
process.env.SMTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
fixture.close();
const jar = new Map();
const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: key => jar.has(key) ? { value: jar.get(key) } : undefined }) };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { getDb } = require('../src/lib/db.ts');
const access = require('../src/lib/imas/access.ts');
const imas = require('../src/lib/imas/index.ts');
const { dictionaries } = require('../src/lib/i18n/messages/index.ts');
const { translateServerError } = require('../src/lib/errors.ts');
const db = getDb();
db.prepare("INSERT INTO Company(id,name,code,vatCode,isVatPayer,taxMode,currencyCode,isDefault,createdAt,updatedAt) VALUES(1,'UAB Ąžuolas','300000001','LT100000000011',1,'STANDARD_VAT','EUR',0,datetime('now'),datetime('now')),(2,'MB Kita','300000002',NULL,0,'NON_VAT','EUR',0,datetime('now'),datetime('now'))").run();
let server;
after(() => { server?.stop(); db.close(); fs.rmSync(temp, { recursive: true, force: true }); });

const START = '2026-11-01', END = '2026-11-30', deps = { today: '2026-12-10' };
const sale = (number, date, net) => {
  const id = db.prepare("INSERT INTO Sale(companyId,series,number,saleDate,clientName,clientCode,clientVatCode,sumWithoutVat,vat,sumWithVat,sellerVatMode,sellerIsVatPayer,statusName,createdAt) VALUES(1,'SF',?,?,'UAB Pirkėjas','300000009','LT100000000099',?,?,?,'STANDARD_VAT',1,'Neapmokėta',datetime('now'))").run(number, date, net, net * 0.21, net * 1.21).lastInsertRowid;
  db.prepare("INSERT INTO SaleItem(saleId,itemName,quantity,price,sumWithoutVat,sumWithVat,vatRate) VALUES(?,'Paslauga',1,?,?,?,21)").run(id, net, net, net * 1.21);
};
sale('1', '2026-11-05', 100);
const status = code => e => e.status === code;
const upload = (again = false) => imas.uploadIsaf(db, 1, 7, START, END, again, deps);
const check = () => imas.checkIsaf(db, 1, 7, START, END, deps);
const submit = () => imas.submitIsaf(db, 1, 7, START, END, deps);
const certificate = (options) => { const key = crypto.createPrivateKey(require('../src/lib/company-mail.ts').decryptSecret(db.prepare('SELECT pendingKeyEncrypted k FROM ImasCertificate WHERE companyId=1').get().k, 1)); return issue(crypto.createPublicKey(key), '300000001', options); };
const register = (number, type, over = {}) => ({ number, type, status: 'PREPARING', start: START, end: END, ...over });

test('certificate: the key never leaves the program, only a certificate of its own request is taken', () => {
  assert.throws(() => access.setImasEnvironment(db, 1, 'PRODUCTION'), status(400));
  const made = access.requestCertificate(db, 1);
  assert.match(made.csr, /^-----BEGIN CERTIFICATE REQUEST-----\n[\s\S]+\n-----END CERTIFICATE REQUEST-----\n$/);
  assert.equal(access.requestCertificate(db, 1).csr, made.csr, 'the same request again: an ordered certificate fits only its key');
  const body = Buffer.from(made.csr.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  assert.ok(body.includes(Buffer.from('UAB Ąžuolas')) && body.includes(Buffer.from('300000001')));
  const stored = db.prepare('SELECT * FROM ImasCertificate WHERE companyId=1').get();
  assert.ok(!JSON.stringify(stored).includes('PRIVATE KEY')); assert.ok(!JSON.stringify(made).includes('Key'));
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => access.saveCertificate(db, 1, issue(other.publicKey, 'x').toString('base64')), /ne pagal/);
  assert.throws(() => access.saveCertificate(db, 1, Buffer.from('ne sertifikatas').toString('base64')), /nėra sertifikatas/);
  assert.throws(() => access.saveCertificate(db, 1, certificate({ to: Date.now() - 1000 }).toString('base64')), /pasibaigęs/);
  const saved = access.saveCertificate(db, 1, certificate().toString('base64')); // DER, as i.MAS gives it
  assert.deepEqual([saved.hasCertificate, saved.csr, saved.environment, saved.expired], [true, null, 'OFF', false]);
  // A renewal does not touch the certificate in use; PEM is taken too.
  const inUse = () => db.prepare('SELECT certificate, keyEncrypted FROM ImasCertificate WHERE companyId=1').get(), before = inUse();
  access.requestCertificate(db, 1);
  assert.deepEqual(inUse(), before);
  access.saveCertificate(db, 1, Buffer.from(pem(certificate())).toString('base64'));
  assert.equal(access.imasSettings(db, 2).hasCertificate, false);
  assert.equal(access.imasSettings(db, 1, Date.now() + 100 * 86_400_000).expired, true);
});

test('nothing is sent while sending is off, for an unfinished or partial period, or without a file', async () => {
  server = await startImas();
  await assert.rejects(upload(), /išjungtas/);
  access.setImasEnvironment(db, 1, 'PRODUCTION');
  await assert.rejects(imas.uploadIsaf(db, 1, 7, START, END, false, { today: END }), /nesibaigė/);
  for (const [a, b] of [['2026-11-01', '2026-12-31'], ['2026-01-01', '2026-12-31'], ['2026-11-02', '2026-11-30'], ['2026-13-01', '2026-13-31']]) assert.throws(() => imas.isafPeriod(a, b), status(400), a + b);
  assert.deepEqual(imas.isafPeriod('2026-07-01', '2026-12-31'), { start: '2026-07-01', end: '2026-12-31' });
  assert.deepEqual(imas.isafPeriod('2028-02-01', '2028-02-29'), { start: '2028-02-01', end: '2028-02-29' });
  await assert.rejects(imas.uploadIsaf(db, 2, 7, START, END, false, deps), /neįkeltas/);
  await assert.rejects(check(), /dar nesiųstas/);
  await assert.rejects(submit(), status(409));
  db.prepare("UPDATE SaleItem SET vatRate=0 WHERE saleId=1").run();
  await assert.rejects(upload(), /neparuoštas/);
  db.prepare("UPDATE SaleItem SET vatRate=21 WHERE saleId=1").run();
  assert.deepEqual(server.state.calls, []); assert.equal(imas.isafFiling(db, 1, START, END).transfers.length, 0);
});

test('connection check: the certificate opens the service, the namespace comes from the imported schema', async () => {
  const good = await imas.testImas(db, 1);
  assert.equal(good.lastError, null); assert.ok(good.lastCheckedAt);
  assert.deepEqual(server.state.calls, ['GET /isaf-uploader/services/uploader?wsdl', 'GET /isaf-uploader/services/uploader?xsd=1&v=2']);
  assert.deepEqual([...server.state.clients], ['300000001']); assert.equal(server.state.host, 'imas-ws.vmi.lt');
  access.setImasEnvironment(db, 1, 'DEMO'); await imas.testImas(db, 1);
  assert.equal(server.state.host, 'imas-demo.vmi.lt:8443');
  access.setImasEnvironment(db, 1, 'PRODUCTION');
  const wsdl = server.state.wsdl; server.state.wsdl = '<html>Priežiūra</html>';
  assert.match((await imas.testImas(db, 1)).lastError, /nesuprantamas/);
  const failed = await upload();
  assert.equal(failed.stage, 'NONE'); assert.equal(failed.transfers[0].result, 'ERROR'); assert.equal(server.state.files.length, 0);
  server.state.wsdl = wsdl;
  // Without an accepted certificate the server ends the connection before anything is sent.
  const { imasTransport } = require('../src/lib/imas/client.ts');
  const refused = await imas.testImas(db, 1, { transport: c => imasTransport({ ...c, cert: '', key: '' }) });
  assert.match(refused.lastError, /sertifikato nepriėmė|neatsako/); assert.deepEqual(server.state.files, []);
});

test('upload, check, confirm: only the confirmation files the registers, exactly those shown', async () => {
  let r = await upload();
  assert.equal(r.stage, 'UPLOADED');
  const [file] = server.state.files;
  assert.match(file.content, /^<\?xml[\s\S]*<RegistrationNumber>300000001<[\s\S]*<SelectionStartDate>2026-11-01<[\s\S]*SF ?1</);
  assert.equal(r.current.trackingNumber, 'T-1'); assert.equal(r.current.requestNumber, file.request);
  await assert.rejects(upload(), /jau buvo siųstas/);
  assert.equal((await check()).stage, 'UPLOADED'); // still being processed
  await assert.rejects(submit(), /patikrinkite būseną/);
  file.state = 'ACCEPTED';
  assert.match((await check()).current.message, /dar neparodė/);
  server.state.registers = [register('11', 'SALES_REGISTRY'), register('12', 'PURCHASE_REGISTRY', { parts: [{ tracking: 'T-1' }, { tracking: 'P', source: 'PORTAL_FORM' }], errors: [{ severity: 'WARNING', no: '14062', code: 'SALES_DUPLICATE_ENTRIES', text: 'Peržiūrėti dublikatus' }] }),
    register('13', 'SALES_REGISTRY', { start: '2026-10-01', end: '2026-10-31' }), register('14', 'SALES_REGISTRY', { cancelled: true }), register('15', 'SALES_REGISTRY', { status: 'ACCEPTED' })];
  r = await check();
  assert.equal(r.stage, 'READY');
  assert.deepEqual(r.current.registers.map(x => [x.number, x.foreignParts]), [['11', false], ['12', true]]);
  assert.deepEqual(r.current.registers[1].errors, [{ severity: 'WARNING', code: '14062 SALES_DUPLICATE_ENTRIES', text: 'Peržiūrėti dublikatus vieta' }]);
  assert.equal(server.state.calls.includes('SubmitRegistry'), false);
  // The books changed after the upload: what would be filed is not what they say now.
  sale('2', '2026-11-20', 50);
  await assert.rejects(submit(), /pasikeitė/);
  db.prepare("DELETE FROM SaleItem WHERE saleId=(SELECT id FROM Sale WHERE number='2')").run(); db.prepare("DELETE FROM Sale WHERE number='2'").run();
  r = await submit();
  assert.equal(r.stage, 'SUBMITTED');
  assert.deepEqual(server.state.registers.map(x => x.status), ['SUBMITTED', 'SUBMITTED', 'PREPARING', 'PREPARING', 'ACCEPTED']);
  await assert.rejects(submit(), status(409));
  server.state.registers[0].status = 'ACCEPTED'; assert.equal((await check()).stage, 'SUBMITTED');
  server.state.registers[1].status = 'ACCEPTED'; assert.equal((await check()).stage, 'ACCEPTED');
  assert.deepEqual(r.transfers.at(-1).action, 'UPLOAD');
  assert.equal(db.prepare('SELECT COUNT(DISTINCT actorId) n FROM IsafTransfer').get().n, 1);
});

test('a refused file, registers with errors and a refused register', async () => {
  let r = await upload(true);
  assert.equal(r.stage, 'UPLOADED');
  Object.assign(server.state.files.at(-1), { state: 'REJECTED', errors: [{ no: '12002', code: 'SUBMITTER_INFO_MISMATCH', text: 'Naudotojas nėra įgaliotas' }] });
  r = await check();
  assert.equal(r.stage, 'FILE_REJECTED'); assert.match(r.current.errors[0].text, /nėra įgaliotas/);
  await upload(); // a refused file is simply sent again
  server.state.files.at(-1).state = 'ACCEPTED';
  server.state.registers = [register('21', 'SALES_REGISTRY', { errors: [{ no: '14029', code: 'CUSTOMER_REG_NO_EMPTY', text: 'Neužpildytas kodas' }] })];
  assert.equal((await check()).stage, 'BLOCKED');
  await assert.rejects(submit(), status(409));
  server.state.registers[0].errors = [];
  assert.equal((await check()).stage, 'READY');
  // Errors that appear between the check and the confirmation stop it too.
  server.state.registers[0].errors = [{ no: '1', code: 'X', text: 'Klaida' }];
  assert.equal((await submit()).stage, 'BLOCKED'); assert.equal(server.state.registers[0].status, 'PREPARING');
  server.state.registers[0].errors = []; await check(); await submit();
  server.state.registers[0].status = 'REJECTED';
  assert.equal((await check()).stage, 'REJECTED');
});

test('a broken connection: nothing is guessed, i.MAS is asked by the number of the program', async () => {
  server.state.on.Upload = (xml, file, go) => { go(); return 'drop'; }; // received, the answer lost
  let r = await upload(true);
  assert.equal(r.stage, 'UNKNOWN'); assert.equal(r.current.trackingNumber, null);
  delete server.state.on.Upload;
  await assert.rejects(upload(), status(409));
  server.state.files.at(-1).state = 'ACCEPTED';
  server.state.registers = [register('31', 'SALES_REGISTRY'), register('32', 'PURCHASE_REGISTRY')];
  assert.equal((await check()).stage, 'READY');
  // The second register: the connection breaks after the first is filed.
  server.state.on.SubmitRegistry = (xml, file, go) => xml.includes('>32<') ? 'drop' : go();
  r = await submit();
  assert.equal(r.stage, 'UNKNOWN'); assert.deepEqual(server.state.registers.map(x => x.status), ['SUBMITTED', 'PREPARING']);
  delete server.state.on.SubmitRegistry;
  assert.equal((await check()).stage, 'READY');
  const before = server.state.calls.filter(c => c === 'SubmitRegistry').length;
  assert.equal((await submit()).stage, 'SUBMITTED');
  assert.equal(server.state.calls.filter(c => c === 'SubmitRegistry').length, before + 1, 'the filed register is not filed again');
  // An upload i.MAS refused in words changes nothing about the file sent before.
  server.state.on.Upload = () => errorsAnswer('11003', 'IDENTICAL_FILE_ALREADY_UPLOADED', 'Identiška rinkmena jau buvo įkelta.');
  r = await upload(true);
  assert.equal(r.stage, 'SUBMITTED'); assert.equal(r.transfers[0].result, 'ERROR'); assert.match(r.transfers[0].errors[0].text, /Identiška/);
  delete server.state.on.Upload;
  // Two presses at once send one file.
  let release; const gate = new Promise(y => { release = y; });
  const { imasTransport } = require('../src/lib/imas/client.ts');
  const slow = imas.uploadIsaf(db, 1, 7, START, END, true, { ...deps, transport: async c => { await gate; return imasTransport(c); } });
  await assert.rejects(upload(true), /jau siunčiamas/);
  release(); assert.equal((await slow).stage, 'UPLOADED');
});

test('a certificate without the right to ask by taxpayer: only registers that hold the sent file are taken', async () => {
  server.state.on.GetRegistryNumbersByTaxPayer = () => errorsAnswer('14408', 'PROXY_INFO_MISMATCH', 'Naudotojas nėra įgaliotas');
  const f = server.state.files.at(-1); f.state = 'ACCEPTED';
  server.state.registers = [register('41', 'SALES_REGISTRY', { parts: [{ tracking: f.tracking }] }), register('42', 'SALES_REGISTRY', { parts: [{ tracking: 'KITOS-IMONES' }] })];
  const r = await check();
  assert.deepEqual([r.stage, r.current.registers.map(x => x.number)], ['READY', ['41']]);
  delete server.state.on.GetRegistryNumbersByTaxPayer;
  // An answer about another taxpayer is not used at all.
  await upload(true); server.state.files.at(-1).state = 'ACCEPTED';
  server.state.on.GetRegistryNumbersByTaxPayer = () => '<n:operationStatus>SUCCESS</n:operationStatus><n:RegistrationNumber>999999999</n:RegistrationNumber>';
  assert.equal((await check()).transfers[0].result, 'ERROR');
  delete server.state.on.GetRegistryNumbersByTaxPayer;
});

test('the demo environment keeps its own history; removing the certificate stops sending; every text is translated', async () => {
  access.setImasEnvironment(db, 1, 'DEMO');
  assert.deepEqual([imas.isafFiling(db, 1, START, END).stage, imas.isafFiling(db, 1, START, END).transfers.length], ['NONE', 0]);
  await upload(); assert.equal(server.state.host, 'imas-demo.vmi.lt:8443');
  access.setImasEnvironment(db, 1, 'OFF');
  assert.ok(imas.isafFiling(db, 1, START, END).transfers.length > 10);
  access.removeImas(db, 1);
  await assert.rejects(check(), /neįkeltas/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ImasCertificate').get().n, 0);
  for (const { message } of db.prepare("SELECT DISTINCT message FROM IsafTransfer WHERE message<>''").all()) for (const lang of ['ru', 'en']) assert.notEqual(translateServerError(message, lang), message, message);
  for (const lang of ['lt', 'ru', 'en']) for (const s of ['SENDING', 'UPLOADED', 'FILE_REJECTED', 'READY', 'BLOCKED', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'UNKNOWN', 'ERROR']) assert.ok(dictionaries[lang][`imas.stage_${s}`], s);
});

test('routes need a session', async () => {
  const request = (url, method = 'GET') => new Request('http://localhost' + url, { method, ...(method === 'GET' ? {} : { body: '{}' }) });
  const settings = require('../src/app/api/settings/imas/route.ts'), filing = require('../src/app/api/tax-reports/isaf/imas/route.ts'), test = require('../src/app/api/settings/imas/check/route.ts');
  for (const r of [await settings.GET(), await settings.PUT(request('/', 'PUT')), await settings.DELETE(request('/', 'DELETE')), await test.POST(request('/', 'POST')), await filing.GET(request('/?start=2026-11-01&end=2026-11-30')), await filing.POST(request('/', 'POST'))]) assert.equal(r.status, 401);
});
