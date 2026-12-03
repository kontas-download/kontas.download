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

const sched = require('../src/lib/bank-sync/scheduler.ts');
const hours = h => new Date(`2026-12-03T${String(h).padStart(2, '0')}:00:00Z`); // Vilnius = UTC+2 in December
const txOk = { transactions: [], continuation_key: null };
const runsToday = id => db.prepare("SELECT COUNT(*) n FROM AutomationRun WHERE job='bankSync' AND trigger='schedule' AND json_extract(detailsJson,'$.accountId')=?").get(id).n;
const enable = (id, extra = '') => db.prepare(`UPDATE BankApiAccount SET enabled=1 ${extra} WHERE id=?`).run(id);

test('setup', async () => {
  db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(1,'c@example.test','C','unused','admin',datetime('now'))").run();
  jar.set('auth_session', auth.createSessionToken({ id: 1 })); jar.set('active_company_id', '1');
  saveBaseUrl(db, 'https://kontas.example');
  const r = await settingsRoute.PUT(request('PUT', { applicationId: 'app-1', privateKey: pem, enabled: true }), EB); assert.equal(r.status, 200);
  db.prepare("INSERT INTO AutomationSettings(companyId,notifyEmail) VALUES(1,'owner@example.test')").run();
});

test('scheduler: window, 6 h spacing, daily limit, autoSync and AUTOMATION-independent selection', async () => {
  reset();
  const f = mockFetch({ txPages: [txOk, txOk, txOk, txOk, txOk] });
  const id = await connect(1, f, hours(8));
  assert.deepEqual(sched.dueAccounts(db, hours(8)), [], 'not enabled yet');
  enable(id);
  assert.deepEqual(await sched.runBankSyncTick(db, { now: hours(4), fetch: f }), [], '06:00 Vilnius is outside the window');
  assert.deepEqual(await sched.runBankSyncTick(db, { now: hours(20), fetch: f }), [], '22:00 Vilnius is outside the window');
  const first = await sched.runBankSyncTick(db, { now: hours(6), fetch: f });
  assert.equal(first.length, 1); assert.ok(first[0].ok);
  assert.equal(f.calls.filter(c => /transactions$/.test(c.path))[0].headers['Psu-Ip-Address'], undefined, 'background sync sends no PSU headers');
  assert.deepEqual(await sched.runBankSyncTick(db, { now: hours(8), fetch: f }), [], 'last attempt is younger than 6 h');
  assert.equal((await sched.runBankSyncTick(db, { now: hours(12), fetch: f })).length, 1);
  assert.equal((await sched.runBankSyncTick(db, { now: hours(18), fetch: f })).length, 1);
  assert.equal(runsToday(id), 3);
  assert.deepEqual(sched.dueAccounts(db, new Date('2026-12-03T21:00:00Z')), [], 'fourth read the same Vilnius day is refused');
  assert.equal(sched.dueAccounts(db, new Date('2026-12-04T08:00:00Z')).length, 1, 'next day allowed again');
});

test('scheduler: rate-limit answer is not retried within 6 h and counts against the limit', async () => {
  reset();
  const f = mockFetch({ txError: { status: 429, body: { code: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'limit' } } });
  const id = await connect(1, f, hours(8)); enable(id);
  const r = await sched.runBankSyncTick(db, { now: hours(6), fetch: f });
  assert.equal(r[0].ok, false);
  assert.deepEqual(await sched.runBankSyncTick(db, { now: hours(10), fetch: f }), []);
  assert.equal(runsToday(id), 1);
});

test('scheduler: autoSync=0 is skipped by the schedule but manual sync still works; PATCH accepts autoSync', async () => {
  reset();
  const f = mockFetch();
  const id = await connect(1, f, hours(8)); enable(id);
  assert.equal((await accountsRoute.PATCH(request('PATCH', { id, autoSync: false }), EB)).status, 200);
  assert.equal(db.prepare('SELECT autoSync FROM BankApiAccount WHERE id=?').get(id).autoSync, 0);
  assert.equal((await accountsRoute.PATCH(request('PATCH', { id, autoSync: 'x' }), EB)).status, 400);
  assert.deepEqual(await sched.runBankSyncTick(db, { now: hours(6), fetch: f }), []);
  const manual = await bankApi.syncAccount(db, 1, id, { fetch: f, now: hours(6), psuHeaders: { ip: '1.2.3.4', userAgent: 'x' }, trigger: 'manual' });
  assert.ok(manual.ok);
  await accountsRoute.PATCH(request('PATCH', { id, autoSync: true }), EB);
  assert.equal(sched.dueAccounts(db, hours(18)).length, 1);
});

test('scheduler: expired or revoked sessions are not synced', async () => {
  reset();
  const f = mockFetch();
  const id = await connect(1, f, hours(8)); enable(id);
  db.prepare("UPDATE BankApiSession SET status='REVOKED'").run();
  assert.deepEqual(sched.dueAccounts(db, hours(12)), []);
  db.prepare("UPDATE BankApiSession SET status='AUTHORIZED', validUntil='2026-12-01T00:00:00Z'").run();
  assert.deepEqual(sched.dueAccounts(db, hours(12)), []);
});

test('consent notices: once 7 days before, once when ended, dedupe', async () => {
  reset(); db.prepare('DELETE FROM AutomationSent').run();
  const f = mockFetch();
  const id = await connect(1, f, hours(8)); enable(id);
  const sent = [];
  const send = async (_db, companyId, email, subject, body) => { sent.push({ companyId, email, subject, body }); };
  assert.deepEqual(await sched.sendConsentNotices(db, { now: hours(10), send }), [], 'valid until 2027-05-30: far away');
  db.prepare("UPDATE BankApiSession SET validUntil='2026-12-09T00:00:00Z'").run();
  assert.equal((await sched.sendConsentNotices(db, { now: hours(10), send })).length, 1);
  assert.equal(sent.length, 1); assert.equal(sent[0].email, 'owner@example.test'); assert.match(sent[0].subject, /baigiasi/);
  await sched.sendConsentNotices(db, { now: hours(12), send });
  assert.equal(sent.length, 1, 'no second warning');
  db.prepare("UPDATE BankApiSession SET status='REVOKED'").run();
  assert.equal((await sched.sendConsentNotices(db, { now: hours(14), send })).length, 1);
  await sched.sendConsentNotices(db, { now: hours(16), send });
  assert.equal(sent.length, 2); assert.match(sent[1].subject, /nebegalioja/);
  // a session whose date passed becomes EXPIRED and is announced once
  reset(); db.prepare('DELETE FROM AutomationSent').run(); sent.length = 0;
  const id2 = await connect(1, mockFetch({ sessionId: 'S2' }), hours(8)); enable(id2);
  db.prepare("UPDATE BankApiSession SET validUntil='2026-12-02T00:00:00Z'").run();
  await sched.sendConsentNotices(db, { now: hours(10), send });
  assert.equal(db.prepare('SELECT status FROM BankApiSession').get().status, 'EXPIRED');
  assert.equal(sent.length, 1);
  // without a notification e-mail nothing is sent and nothing is marked as sent
  reset(); db.prepare('DELETE FROM AutomationSent').run(); sent.length = 0; db.prepare("UPDATE AutomationSettings SET notifyEmail=NULL").run();
  const id3 = await connect(1, mockFetch({ sessionId: 'S3' }), hours(8)); enable(id3);
  db.prepare("UPDATE BankApiSession SET status='REVOKED'").run();
  await sched.sendConsentNotices(db, { now: hours(10), send });
  assert.equal(sent.length, 0);
});

test('the daily cron request also runs the bank tick (a sleeping container has no clock of its own)', async () => {
  reset(); db.prepare('UPDATE AutomationSettings SET notifyEmail=NULL').run();
  const id = await connect(1, mockFetch({ sessionId: 'S4' })); enable(id);
  // an outdated consent is marked by the tick at any hour and without a network call
  db.prepare("UPDATE BankApiSession SET validUntil='2020-01-01T00:00:00Z'").run();
  process.env.INTERNAL_BRIDGE_KEY = 'k'.repeat(40);
  const route = require('../src/app/api/internal/automation/route.ts');
  assert.equal((await route.POST(new Request('http://localhost/api/internal/automation', { method: 'POST' }))).status, 401);
  assert.equal(db.prepare('SELECT status FROM BankApiSession').get().status, 'AUTHORIZED');
  assert.equal((await route.POST(new Request('http://localhost/api/internal/automation', { method: 'POST', headers: { 'x-d1-bridge-key': process.env.INTERNAL_BRIDGE_KEY } }))).status, 200);
  assert.equal(db.prepare('SELECT status FROM BankApiSession').get().status, 'EXPIRED');
});
