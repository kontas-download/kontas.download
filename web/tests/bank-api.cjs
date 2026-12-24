const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
process.env.SMTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-bankapi-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
const company = fixture.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (?, ?, ?, 'EUR', 0, datetime('now'), datetime('now'))");
company.run(1, 'Company A', '111');
company.run(2, 'Company B', '222');
fixture.close();
const jar = new Map();
const realLoad = Module._load;
Module._load = function(name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: key => jar.has(key) ? { value: jar.get(key) } : undefined }) };
  if (name === 'next/navigation') return { redirect: url => { throw new Error('redirect:' + url); } };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const auth = require('../src/lib/auth.ts');
const { getDb } = require('../src/lib/db.ts');
const { parseCamt053, looksLikeXml } = require('../src/lib/bank-camt.ts');
const db = getDb();
const request = (method, body) => new Request('http://localhost:3000/api/test', { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });

const bankApi = require('../src/lib/bank-sync/index.ts');
const eb = require('../src/lib/bank-sync/enablebanking.ts');
const P = bankApi.getProvider('enablebanking');
const ctxp = provider => ({ params: Promise.resolve({ provider }) });
const EB = ctxp('enablebanking');
const { saveBaseUrl } = require('../src/lib/api-access.ts');
const settingsRoute = require('../src/app/api/bank/connect/[provider]/settings/route.ts');
const startRoute = require('../src/app/api/bank/connect/[provider]/start/route.ts');
const callbackRoute = require('../src/app/api/bank/connect/[provider]/callback/route.ts');
const accountsRoute = require('../src/app/api/bank/connect/[provider]/accounts/route.ts');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const NOW = new Date('2026-12-03T10:00:00Z');
const IBAN = 'LT123456789012345678';

const tx = (o) => ({ entry_reference: o.ref, transaction_amount: { amount: o.amount, currency: o.ccy || 'EUR' }, credit_debit_indicator: o.dir, status: o.status || 'BOOK', booking_date: o.date, creditor: { name: o.creditor }, debtor: { name: o.debtor }, remittance_information: o.info || ['SF 1', 'x'], reference_number: o.refno });
// Router-style fetch mock; records calls. txPages: array of response bodies returned in order for the transactions endpoint.
function mockFetch(opts = {}) {
  const calls = [];
  const pages = [...(opts.txPages || [])];
  const fn = async (url, init = {}) => {
    const u = new URL(url); calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
    if (u.pathname === '/aspsps') return reply(200, { aspsps: [{ name: 'Swedbank', country: 'LT', maximum_consent_validity: 15552000, psu_types: ['business'] }] });
    if (u.pathname === '/auth') return reply(200, { url: 'https://bank.example/auth', authorization_id: 'a1' });
    if (u.pathname === '/sessions' && init.method === 'POST') return reply(200, { session_id: opts.sessionId || 'S1', accounts: [{ uid: 'acc-1', account_id: { iban: 'LT12 3456 7890 1234 5678' }, name: 'Main', currency: 'EUR' }], access: { valid_until: '2027-05-30T00:00:00Z' } });
    if (/^\/sessions\//.test(u.pathname)) return reply(200, { status: opts.sessionStatus || 'AUTHORIZED' });
    if (/\/transactions$/.test(u.pathname)) { if (opts.txError) return reply(opts.txError.status, opts.txError.body); return reply(200, pages.shift() || { transactions: [], continuation_key: null }); }
    return reply(404, { message: 'nope' });
  };
  fn.calls = calls;
  return fn;
}
const reset = () => { for (const t of ['BankApiAuthState', 'BankApiAccount', 'BankApiSession', 'BankTransaction', 'AutomationRun']) db.prepare(`DELETE FROM ${t}`).run(); };
const connect = async (companyId, fetch, now = NOW) => {
  const { state } = await bankApi.startAuthorization(db, companyId, P, { name: 'Swedbank', country: 'LT' }, { fetch, now });
  await bankApi.completeAuthorization(db, companyId, P, 'code', state, { fetch, now });
  return db.prepare('SELECT id FROM BankApiAccount WHERE companyId=? ORDER BY id DESC').get(companyId).id;
};

test('setup', async () => {
  db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(1,'c@example.test','C','unused','admin',datetime('now'))").run();
  jar.set('auth_session', auth.createSessionToken({ id: 1 })); jar.set('active_company_id', '1');
  saveBaseUrl(db, 'https://kontas.example');
  for (const [id, key] of [[1, pem], [2, pem]]) {
    jar.set('active_company_id', String(id));
    const r = await settingsRoute.PUT(request('PUT', { applicationId: 'app-' + id, privateKey: key, enabled: true }), EB); assert.equal(r.status, 200);
  }
  jar.set('active_company_id', '1');
});

test('settings never return the private key and reject invalid keys', async () => {
  const r = await settingsRoute.GET(request('GET'), EB); const text = await r.text();
  assert.ok(!text.includes('PRIVATE KEY') && !text.includes('privateKey')); const body = JSON.parse(text);
  assert.equal(body.hasKey, true); assert.equal(body.applicationId, 'app-1'); assert.equal(body.redirectUrl, 'https://kontas.example/api/bank/connect/enablebanking/callback');
  assert.ok(!db.prepare('SELECT privateKeyEncrypted k FROM BankApiSettings WHERE companyId=1').get().k.includes('PRIVATE KEY'));
  assert.equal((await settingsRoute.PUT(request('PUT', { privateKey: 'not a key' }), EB)).status, 400);
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.equal((await settingsRoute.PUT(request('PUT', { privateKey: ec }), EB)).status, 400);
  assert.equal((await settingsRoute.GET(request('GET'), EB).then(x => x.json())).hasKey, true);
});

test('JWT has the Enable Banking header and claims and verifies with the public key', () => {
  const jwt = eb.createJwt('app-1', pem, NOW); const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'RS256', kid: 'app-1' });
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.deepEqual(claims, { iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: NOW.getTime() / 1000, exp: NOW.getTime() / 1000 + 3600 });
  assert.equal(crypto.createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url')), true);
  assert.equal(crypto.createVerify('RSA-SHA256').update(`${h}.${p}x`).verify(publicKey, Buffer.from(s, 'base64url')), false);
});

test('mapTransaction', () => {
  const w = [];
  const credit = eb.mapTransaction(tx({ ref: 'E1', amount: '121.00', dir: 'CRDT', date: '2026-12-01', debtor: 'Klientas', creditor: 'Aš', refno: 'R-9' }), IBAN, w);
  assert.deepEqual([credit.date, credit.sum, credit.clientName, credit.details, credit.reference, credit.account], ['2026-12-01', 121, 'Klientas', 'SF 1; x', 'R-9', IBAN]);
  const debit = eb.mapTransaction(tx({ ref: 'E2', amount: '-60.50', dir: 'DBIT', date: '2026-12-02', debtor: 'Aš', creditor: 'Tiekėjas' }), IBAN, w);
  assert.equal(debit.sum, -60.5); assert.equal(debit.clientName, 'Tiekėjas'); assert.equal(debit.reference, 'E2');
  assert.equal(eb.mapTransaction(tx({ ref: 'E3', amount: '5', dir: 'CRDT', date: '2026-12-02', status: 'PDNG' }), IBAN, w), null); assert.deepEqual(w, []);
  assert.equal(eb.mapTransaction(tx({ ref: 'E4', amount: '5', dir: 'CRDT', date: '2026-12-02', ccy: 'USD' }), IBAN, w), null); assert.equal(w.length, 1); assert.match(w[0], /ne EUR/);
  assert.equal(credit.hash, crypto.createHash('sha256').update(`enablebanking|${IBAN}|E1`).digest('hex'));
  assert.equal(eb.mapTransaction(tx({ ref: 'E1', amount: '121.00', dir: 'CRDT', date: '2026-12-01', debtor: 'Kitas' }), IBAN).hash, credit.hash);
  assert.notEqual(eb.mapTransaction(tx({ ref: 'E1', amount: '121.00', dir: 'CRDT', date: '2026-12-01' }), 'LT00').hash, credit.hash);
  const noRef = tx({ amount: '1.00', dir: 'CRDT', date: '2026-12-01', debtor: 'A' });
  assert.equal(eb.mapTransaction(noRef, IBAN).hash, eb.mapTransaction({ ...noRef }, IBAN).hash);
});

test('authorization state: start, route, validation', async () => {
  reset();
  const f = mockFetch();
  const { url, state } = await bankApi.startAuthorization(db, 1, P, { name: 'Swedbank', country: 'LT' }, { fetch: f, now: NOW });
  assert.equal(url, 'https://bank.example/auth');
  const auth1 = f.calls.find(c => c.path === '/auth');
  assert.equal(auth1.body.redirect_url, 'https://kontas.example/api/bank/connect/enablebanking/callback'); assert.equal(auth1.body.psu_type, 'business'); assert.equal(auth1.body.state, state); assert.equal(auth1.body.aspsp.name, 'Swedbank');
  assert.match(auth1.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(JSON.parse(Buffer.from(auth1.headers.Authorization.split('.')[0].replace('Bearer ', ''), 'base64url')).kid, 'app-1');
  await assert.rejects(() => bankApi.startAuthorization(db, 1, P, { name: 'Nežinomas', country: 'LT' }, { fetch: f, now: NOW }), /nepalaikomas/);
  // wrong company: refused, and the state is burnt
  jar.set('active_company_id', '2');
  await assert.rejects(() => bankApi.completeAuthorization(db, 2, P, 'code', state, { fetch: f, now: NOW }), /kitai įmonei/);
  await assert.rejects(() => bankApi.completeAuthorization(db, 1, P, 'code', state, { fetch: f, now: NOW }), /panaudota/);
  jar.set('active_company_id', '1');
  // reused after success
  const s2 = (await bankApi.startAuthorization(db, 1, P, { name: 'Swedbank', country: 'LT' }, { fetch: f, now: NOW })).state;
  await bankApi.completeAuthorization(db, 1, P, 'code', s2, { fetch: f, now: NOW });
  await assert.rejects(() => bankApi.completeAuthorization(db, 1, P, 'code', s2, { fetch: f, now: NOW }), /panaudota/);
  // expired (31 minutes)
  const s3 = (await bankApi.startAuthorization(db, 1, P, { name: 'Swedbank', country: 'LT' }, { fetch: f, now: NOW })).state;
  await assert.rejects(() => bankApi.completeAuthorization(db, 1, P, 'code', s3, { fetch: f, now: new Date(NOW.getTime() + 31 * 60000) }), /nebegalioja/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM BankApiAuthState').get().n, 0);
  // callback route: error from the bank and unknown state redirect to the failure page
  for (const q of ['error=access_denied', 'code=c&state=unknown']) {
    const r = await callbackRoute.GET(new Request('http://localhost:3000/api/bank/connect/enablebanking/callback?' + q), EB); assert.equal(r.status, 303); assert.match(r.headers.get('location'), /bankConnect=error$/);
  }
  // session + account created with the default syncFrom (today-89 in Vilnius)
  const acc = db.prepare('SELECT * FROM BankApiAccount WHERE companyId=1').get();
  assert.equal(acc.iban, IBAN); assert.equal(acc.enabled, 0); assert.equal(acc.syncFrom, '2026-09-05');
  const list = await (await accountsRoute.GET(request('GET'), EB)).json(); assert.equal(list.accounts.length, 1); assert.equal(list.sessions[0].status, 'AUTHORIZED');
  assert.equal((await startRoute.POST(request('POST', { name: '', country: 'LT' }), EB)).status, 400);
});

test('sync: pagination, dedupe, overlap, sign, warnings', async () => {
  reset();
  const accountId = await connect(1, mockFetch());
  db.prepare("INSERT INTO BankTransaction(companyId,date,sum,clientName,accountingBankInternalName,importHash,importBatch) VALUES(1,'2026-12-01',121,'Iš camt','LT123456789012345678','camt-hash','batch-1')").run();
  const pages = () => [
    { transactions: [tx({ ref: 'E1', amount: '121.00', dir: 'CRDT', date: '2026-12-01', debtor: 'Klientas' }), tx({ ref: 'E2', amount: '60.50', dir: 'DBIT', date: '2026-12-02', creditor: 'Tiekėjas' })], continuation_key: 'k1' },
    { transactions: [], continuation_key: 'k2' },
    { transactions: [tx({ ref: 'E3', amount: '9.99', dir: 'CRDT', date: '2026-12-02', debtor: 'USD', ccy: 'USD' }), tx({ ref: 'E4', amount: '3.00', dir: 'CRDT', date: '2026-12-03', status: 'PDNG', debtor: 'P' }), tx({ ref: 'E5', amount: '5.00', dir: 'CRDT', date: '2026-12-03', debtor: 'Trečias' })], continuation_key: null },
  ];
  const f = mockFetch({ txPages: pages() });
  const r = await bankApi.syncAccount(db, 1, accountId, { fetch: f, now: NOW, trigger: 'manual', psuHeaders: { ip: '1.2.3.4', userAgent: 'UA' } });
  assert.equal(r.ok, true); assert.equal(r.fetched, 5); assert.equal(r.inserted, 2); assert.equal(r.overlap, 1); assert.deepEqual(r.overlapRows, [{ date: '2026-12-01', sum: 121, clientName: 'Klientas' }]);
  assert.equal(r.warnings.length, 1); assert.match(r.warnings[0], /ne EUR/);
  const calls = f.calls.filter(c => /transactions$/.test(c.path));
  assert.equal(calls.length, 3); assert.equal(calls[1].query.continuation_key, 'k1'); assert.equal(calls[2].query.continuation_key, 'k2');
  assert.deepEqual([calls[0].query.date_from, calls[0].query.date_to], ['2026-09-05', '2026-12-03']); assert.equal(calls[1].query.date_from, '2026-09-05');
  assert.equal(calls[0].headers['Psu-Ip-Address'], '1.2.3.4'); assert.equal(calls[0].headers['Psu-User-Agent'], 'UA');
  const rows = db.prepare("SELECT date,sum,clientName,accountingBankInternalName a,correspondenceAccountCode c,importBatch b FROM BankTransaction WHERE importBatch LIKE 'sync:enablebanking:%' ORDER BY date,sum").all();
  assert.deepEqual(rows.map(x => [x.date, x.sum, x.clientName, x.a, x.c]), [['2026-12-02', -60.5, 'Tiekėjas', IBAN, '2710'], ['2026-12-03', 5, 'Trečias', IBAN, '2710']]);
  const acc = db.prepare('SELECT * FROM BankApiAccount WHERE id=?').get(accountId); assert.equal(acc.lastBookingDate, '2026-12-03'); assert.ok(acc.lastSyncedAt); assert.equal(acc.lastError, null);
  const run = db.prepare("SELECT * FROM AutomationRun WHERE job='bankSync'").get(); assert.equal(run.status, 'OK'); assert.equal(run.trigger, 'manual');
  // second sync (background, no PSU headers): everything is a duplicate or overlap, window starts 5 days before the last booking
  const f2 = mockFetch({ txPages: [{ transactions: pages()[0].transactions.concat(pages()[2].transactions), continuation_key: null }] });
  const r2 = await bankApi.syncAccount(db, 1, accountId, { fetch: f2, now: NOW });
  assert.equal(r2.inserted, 0); assert.equal(r2.duplicates, 2); assert.equal(r2.overlap, 1);
  const c2 = f2.calls.find(c => /transactions$/.test(c.path)); assert.equal(c2.query.date_from, '2026-11-28'); assert.equal(c2.headers['Psu-Ip-Address'], undefined);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM BankTransaction WHERE importBatch LIKE 'sync:enablebanking:%'").get().n, 2);
});

test('expired session marks the status and stops', async () => {
  reset();
  const accountId = await connect(1, mockFetch());
  const r = await bankApi.syncAccount(db, 1, accountId, { fetch: mockFetch({ txError: { status: 401, body: { code: 401, error: 'EXPIRED_SESSION', message: 'Consent is gone (expired)' } } }), now: NOW });
  assert.equal(r.ok, false); assert.match(r.error, /expired/i);
  assert.equal(db.prepare('SELECT status FROM BankApiSession').get().status, 'EXPIRED');
  assert.equal(db.prepare("SELECT status FROM AutomationRun WHERE job='bankSync'").get().status, 'ERROR');
  assert.ok(db.prepare('SELECT lastError FROM BankApiAccount WHERE id=?').get(accountId).lastError);
  // a following sync does not call the bank at all
  const f = mockFetch(); const again = await bankApi.syncAccount(db, 1, accountId, { fetch: f, now: NOW });
  assert.equal(again.ok, false); assert.equal(f.calls.length, 0);
  // consent past validUntil is detected locally
  reset(); const id2 = await connect(1, mockFetch());
  const late = await bankApi.syncAccount(db, 1, id2, { fetch: mockFetch(), now: new Date('2027-06-01T00:00:00Z') });
  assert.equal(late.ok, false); assert.equal(db.prepare('SELECT status FROM BankApiSession').get().status, 'EXPIRED');
});

test('providers: unknown provider is 404, hash and rows carry the provider id', async () => {
  assert.throws(() => bankApi.getProvider('nope'), e => e.status === 404);
  assert.throws(() => bankApi.getProvider('__proto__'), e => e.status === 404);
  for (const route of [settingsRoute.GET(request('GET'), ctxp('nope')), accountsRoute.GET(request('GET'), ctxp('nope')), startRoute.POST(request('POST', { name: 'x', country: 'LT' }), ctxp('nope')), callbackRoute.GET(new Request('http://localhost:3000/x?code=c&state=s'), ctxp('nope'))]) assert.equal((await route).status, 404);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM BankApiAccount WHERE provider<>'enablebanking'").get().n, 0);
});

test('renewed consent keeps the account, its switches and progress', async () => {
  reset();
  const id = await connect(1, mockFetch());
  db.prepare("UPDATE BankApiAccount SET enabled=1, autoSync=0, lastBookingDate='2026-12-01', uid='old-uid' WHERE id=?").run(id);
  db.prepare("UPDATE BankApiSession SET status='EXPIRED'").run();
  await connect(1, mockFetch({ sessionId: 'S2' }));
  const rows = db.prepare('SELECT a.id,a.uid,a.enabled,a.autoSync,a.lastBookingDate,s.sessionId FROM BankApiAccount a JOIN BankApiSession s ON s.id=a.sessionRowId').all();
  assert.deepEqual(rows, [{ id, uid: 'acc-1', enabled: 1, autoSync: 0, lastBookingDate: '2026-12-01', sessionId: 'S2' }]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM BankApiSession').get().n, 1);
});

test('identical payments without a bank reference are both stored, once', async () => {
  reset();
  const id = await connect(1, mockFetch());
  const same = () => tx({ amount: '5.00', dir: 'DBIT', date: '2026-12-02', creditor: 'Shop' });
  const pages = () => mockFetch({ txPages: [{ transactions: [same(), same()], continuation_key: null }] });
  assert.equal((await bankApi.syncAccount(db, 1, id, { fetch: pages(), now: NOW })).inserted, 2);
  const again = await bankApi.syncAccount(db, 1, id, { fetch: pages(), now: NOW });
  assert.equal(again.inserted, 0); assert.equal(again.duplicates, 2);
});

test('callback returns to the configured program address', async () => {
  saveBaseUrl(db, 'https://app.example.test');
  const res = await callbackRoute.GET(new Request('http://0.0.0.0:3000/api/bank/connect/enablebanking/callback?error=access_denied'), EB);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), 'https://app.example.test/bank?bankConnect=error');
});

test('company isolation', async () => {
  reset();
  const id1 = await connect(1, mockFetch({ sessionId: 'S-A' }));
  await connect(2, mockFetch({ sessionId: 'S-B' }));
  await assert.rejects(() => bankApi.syncAccount(db, 2, id1, { fetch: mockFetch(), now: NOW }), /nerasta/);
  jar.set('active_company_id', '2');
  const list = await (await accountsRoute.GET(request('GET'), EB)).json(); assert.equal(list.accounts.length, 1); assert.notEqual(list.accounts[0].id, id1);
  assert.equal((await accountsRoute.PATCH(request('PATCH', { id: id1, enabled: true }), EB)).status, 404);
  assert.equal(db.prepare('SELECT enabled FROM BankApiAccount WHERE id=?').get(id1).enabled, 0);
  await assert.rejects(() => bankApi.deleteSession(db, 2, P, db.prepare("SELECT id FROM BankApiSession WHERE sessionId='S-A'").get().id, { fetch: mockFetch() }), /nerasta/);
  jar.set('active_company_id', '1');
  assert.equal((await settingsRoute.GET(request('GET'), EB).then(x => x.json())).applicationId, 'app-1');
});

const names = require('../src/lib/bank-sync/counterparty.ts');
const CARD = 'PIRKINYS 535550******0000 2026.11.16 59.98 EUR (449286) ';
test('counterparty from card and fee details', () => {
  const of = (d, sum = -1) => names.counterpartyFromDetails(d, sum, 'Swedbank');
  for (const [rest, want] of [['NAMAI STORE 02182 VILNIUS', 'NAMAI STORE'], ['degalai.lt 14302 Vilnius', 'degalai.lt'], ['UAB STATYBOS PREKES LITH 06231 VILNIUS', 'UAB STATYBOS PREKES LITH'], ['STATYBOS PREKES LITHUANI 000 VILNIUS', 'STATYBOS PREKES LITHUANI'],
    ['TIEKEJAS*WORKSPACE PAVYZ D02 R296 CC TIEKEJAS.COM', 'TIEKEJAS*WORKSPACE PAVYZ'], ['TIEKEJAS*VIDEO D02R296 DUBLIN', 'TIEKEJAS*VIDEO'], ['TIEKEJAS *CLOUD ABCDEF D02 R296 8888888888', 'TIEKEJAS *CLOUD ABCDEF'], ['Tiekejas CLOUD ABcD12 2 Dublin', 'Tiekejas CLOUD ABcD12'],
    ['Tiekejas Play 94043 Mountain View', 'Tiekejas Play'], ['PASLAUGERWEA 0000000000 18658850911', 'PASLAUGERWEA'], ['REGISTRAS.LT/SAV 08106 VILNIUS', 'REGISTRAS.LT/SAV'], ['RIMI 24 02182 VILNIUS', 'RIMI 24'], ['SHOP', 'SHOP']]) assert.equal(of(CARD + rest), want);
  assert.equal(of('PIRKINYS 535550******0000 2026.09.22 12.89 USD VALIUTOS KURSAS 1.146797, VALIUTOS KEITIMO MOK 0.28 EUR (468015) PAVYZDYS 10145 TALLINN'), 'PAVYZDYS');
  assert.equal(of('GRĄŽINIMAS 535550******0000 2026.09.24 25.00 EUR (357953) Tiekejas CLOUD ABcD12 2 Dublin', 25), 'Tiekejas CLOUD ABcD12');
  for (const fee of ['Minimalus kasdienių paslaugų mokestis 2026.11', 'Kortelės mėnesinis administravimo mokestis 535550******0000', '3 SIBV grupinio mokėjimo mokestis jurid. 2026-09-21', 'Įkainis už VMP banko viduje']) assert.equal(of(fee), 'Swedbank');
  assert.equal(of('Mėnesinis mokestis už paslaugas', 160), '', 'incoming money is never a bank fee');
  assert.equal(of('Grynieji pinigai'), '');
});

test('sync fills missing names only, and the one-time repair changes nothing but the name', async () => {
  reset();
  const id = await connect(1, mockFetch());
  const pages = () => mockFetch({ txPages: [{ transactions: [tx({ ref: 'n1', amount: '59.98', dir: 'DBIT', date: '2026-11-18', info: [CARD + 'NAMAI STORE 02182 VILNIUS'] }), tx({ ref: 'n2', amount: '7.00', dir: 'DBIT', date: '2026-11-18', creditor: 'UAB Tikra', info: ['Mokestis 5'] })], continuation_key: null }] });
  await bankApi.syncAccount(db, 1, id, { fetch: pages(), now: NOW });
  const list = () => db.prepare('SELECT clientName FROM BankTransaction ORDER BY id').all().map(r => r.clientName);
  assert.deepEqual(list(), ['NAMAI STORE', 'UAB Tikra']);
  const snapshot = () => JSON.stringify([db.prepare('SELECT id,date,sum,number,notes,importHash FROM BankTransaction ORDER BY id').all(), db.prepare("SELECT date,debitAccount,creditAccount,amount,sourceId FROM GeneralEntry WHERE sourceType='BANK' ORDER BY sourceId").all()]);
  const before = snapshot();
  db.prepare("UPDATE BankTransaction SET clientName=NULL WHERE notes LIKE 'PIRKINYS%'").run();
  db.prepare("DELETE FROM AppMigration WHERE version='2026-12-bank-sync-names'").run();
  names.migrateBankSyncNames(db);
  assert.deepEqual(list(), ['NAMAI STORE', 'UAB Tikra']);
  assert.equal(snapshot(), before);
  assert.equal((await bankApi.syncAccount(db, 1, id, { fetch: pages(), now: NOW })).inserted, 0);
});
