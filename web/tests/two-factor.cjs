const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-2fa-'));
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
const auth = require('../src/lib/auth.ts');
const totp = require('../src/lib/two-factor/totp.ts');
const two = require('../src/lib/two-factor/index.ts');
const { dictionaries } = require('../src/lib/i18n/messages/index.ts');
const { getDb } = require('../src/lib/db.ts');
const { setPassword } = require('../scripts/set-password.cjs');
const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
const api = p => require('../src/app/api/' + p + '/route.ts');
const request = (method, body) => new Request('http://localhost:3000/api/x', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const PASS = 'test-password-1', ANA = { id: 1, email: 'ana@example.test' }, JONAS = { id: 2, email: 'jonas@example.test' };
const signIn = async (email, extra = {}) => { const r = await api('auth/login').POST(request('POST', { email, password: PASS, ...extra })); return { status: r.status, body: await r.json(), token: /auth_session=([a-f0-9]{64})/.exec(r.headers.get('set-cookie') || '')?.[1] }; };
const own = async body => { const r = await api('auth/two-factor').POST(request('POST', body)); return { status: r.status, ...(await r.json()) }; };
const step = () => Math.floor(Date.now() / 30000);
const wrong = secret => { const near = [-2, -1, 0, 1, 2].map(i => totp.codeAt(secret, step() + i)); return ['000000', '111111', '222222', '333333', '444444', '555555'].find(c => !near.includes(c)); };
let secret, codes;

test('codes follow the test vectors of RFC 6238 and RFC 4648', () => {
  const key = totp.base32(Buffer.from('12345678901234567890'));
  assert.equal(key, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [time, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) assert.equal(totp.codeAt(key, Math.floor(time / 30)), code);
  for (const n of [1, 2, 3, 4, 5, 10, 20]) { const b = crypto.randomBytes(n); assert.deepEqual(totp.fromBase32(totp.base32(b)), b); }
  const now = 59_000, at = Math.floor(59 / 30);
  assert.equal(totp.matchStep(key, '287082', now), at);
  assert.equal(totp.matchStep(key, '287082', now + 30_000), at); assert.equal(totp.matchStep(key, '287082', now + 61_000), null);
  assert.equal(totp.matchStep(key, '287082', now, at), null, 'a used step does not work again');
  assert.equal(totp.matchStep(key, '28708', now), null);
});

test('turning on asks for the password and a right code; other sessions end; nothing secret is stored readable', async () => {
  for (const [u, role] of [[ANA, 'admin'], [JONAS, 'accountant']]) db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(?,?,'N',?,?,datetime('now'))").run(u.id, u.email, await auth.hashPassword(PASS), role);
  assert.equal((await own({ action: 'start', password: PASS })).status, 401);
  const old = (await signIn(ANA.email)).token; const mine = (await signIn(ANA.email)).token; jar.set('auth_session', mine);
  assert.equal((await own({ action: 'start', password: 'bad' })).status, 400);
  assert.equal((await own({ action: 'confirm', code: '123456' })).status, 409);
  const setup = await own({ action: 'start', password: PASS });
  secret = setup.secret; assert.match(secret, /^[A-Z2-7]{32}$/); assert.ok(setup.qr.size >= 21 && setup.qr.path.startsWith('M'));
  assert.ok((await signIn(ANA.email)).token, 'an unconfirmed setup does not lock anybody out');
  assert.equal((await own({ action: 'confirm', code: wrong(secret) })).status, 400);
  const on = await own({ action: 'confirm', code: totp.codeAt(secret, step()) });
  codes = on.recoveryCodes; assert.equal(new Set(codes).size, 10); assert.match(codes[0], /^([A-Z2-7]{4}-){3}[A-Z2-7]{4}$/);
  assert.equal(auth.verifySessionToken(old), null); assert.ok(auth.verifySessionToken(mine));
  const stored = JSON.stringify([db.prepare('SELECT * FROM UserTwoFactor').all(), db.prepare('SELECT * FROM UserRecoveryCode').all(), db.prepare('SELECT * FROM UserLog').all()]);
  assert.ok(!stored.includes(secret) && !stored.includes(codes[0].replaceAll('-', '')));
  assert.equal((await own({ action: 'start', password: PASS })).status, 409);
});

test('signing in: the password alone gives no session, a code works once, a recovery code works once', async () => {
  db.prepare('UPDATE UserTwoFactor SET lastStep=0').run();
  const first = await signIn(ANA.email);
  assert.deepEqual([first.status, first.body, first.token], [200, { twoFactorRequired: true }, undefined]);
  assert.deepEqual((await signIn(ANA.email, { password: 'bad' })).body.twoFactorRequired, undefined);
  const bad = await signIn(ANA.email, { code: wrong(secret) }); assert.deepEqual([bad.status, bad.token], [401, undefined]);
  for (const code of ['', null, 5, {}, 'x'.repeat(5000)]) assert.equal((await signIn(ANA.email, { code })).token, undefined);
  db.prepare('DELETE FROM LoginAttempt').run();
  const code = totp.codeAt(secret, step());
  assert.ok((await signIn(ANA.email, { code: code.slice(0, 3) + ' ' + code.slice(3) })).token);
  assert.equal((await signIn(ANA.email, { code })).token, undefined, 'replay');
  assert.ok((await signIn(ANA.email, { code: codes[0].toLowerCase() })).token);
  assert.equal((await signIn(ANA.email, { code: codes[0] })).token, undefined);
  assert.equal(two.twoFactorStatus(db, 1).recoveryCodesLeft, 9);
  assert.ok((await signIn(JONAS.email)).token, 'other users sign in as before');
});

test('guessing is limited for a day and cannot lock the owner out', async () => {
  db.prepare('UPDATE UserTwoFactor SET lastStep=0').run(); db.prepare('DELETE FROM LoginAttempt').run();
  const now = Date.now();
  for (let i = 0; i < 10; i++) assert.equal(two.checkSecondStep(db, ANA, wrong(secret), now), 'WRONG');
  assert.equal(two.checkSecondStep(db, ANA, totp.codeAt(secret, step()), now), 'LIMIT');
  assert.equal(two.checkSecondStep(db, ANA, codes[1], now), 'OK');
  const later = now + 25 * 3600_000;
  assert.equal(two.checkSecondStep(db, ANA, totp.codeAt(secret, Math.floor(later / 30000)), later), 'OK');
  db.prepare('DELETE FROM LoginAttempt').run(); db.prepare('UPDATE UserTwoFactor SET lastStep=0').run();
  // The counter of the second step cannot be filled from outside through the e-mail field.
  await api('auth/login').POST(request('POST', { email: ' two-factor:1', password: 'x' }));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM LoginAttempt WHERE email=' two-factor:1'").get().n, 0);
});

test('changing it needs the password and a code; an administrator helps a colleague, not themselves', async () => {
  assert.equal((await own({ action: 'disable', password: PASS })).status, 400);
  assert.equal((await own({ action: 'disable', password: 'bad', code: codes[2] })).status, 400);
  const fresh = await own({ action: 'codes', password: PASS, code: codes[2] });
  assert.equal(fresh.recoveryCodes.length, 10);
  assert.equal((await signIn(ANA.email, { code: codes[3] })).token, undefined, 'old codes are gone');
  const user = api('users/[id]'), patch = (id, body) => user.PATCH(request('PATCH', body), { params: Promise.resolve({ id: String(id) }) });
  assert.equal((await patch(1, { resetTwoFactor: true })).status, 409);
  assert.equal((await patch(2, { resetTwoFactor: true })).status, 409, 'nothing to turn off');
  const other = two.startTwoFactor(db, JONAS); two.confirmTwoFactor(db, JONAS, totp.codeAt(other.secret, step()), '');
  const list = await (await api('users').GET()).json(); assert.deepEqual(list.users.map(u => u.twoFactor), [true, true]);
  assert.ok(!JSON.stringify(list).includes('ncrypted'));
  // A new password alone leaves the second step on.
  await patch(2, { password: PASS }); assert.equal((await signIn(JONAS.email)).body.twoFactorRequired, true);
  assert.equal((await patch(2, { resetTwoFactor: true })).status, 200); assert.ok((await signIn(JONAS.email)).token);
  jar.set('auth_session', (await signIn(JONAS.email)).token); assert.equal((await patch(1, { resetTwoFactor: true })).status, 403);
  jar.set('auth_session', (await signIn(ANA.email, { code: fresh.recoveryCodes[0] })).token);
  assert.deepEqual(await own({ action: 'disable', password: PASS, code: fresh.recoveryCodes[1] }), { status: 200, enabled: false, recoveryCodesLeft: 0 });
  assert.ok((await signIn(ANA.email)).token);
});

test('the emergency command, deletion of a user and the journal', async () => {
  const s = two.startTwoFactor(db, JONAS); two.confirmTwoFactor(db, JONAS, totp.codeAt(s.secret, step()), '');
  const file = process.env.DATABASE_URL.slice(5);
  setPassword(file, JONAS.email, PASS); assert.equal(two.twoFactorEnabled(db, 2), true);
  setPassword(file, JONAS.email, PASS, { resetTwoFactor: true });
  assert.equal(two.twoFactorEnabled(db, 2), false); assert.equal(two.twoFactorStatus(db, 2).recoveryCodesLeft, 0); assert.ok((await signIn(JONAS.email)).token);
  for (const { action } of db.prepare('SELECT DISTINCT action FROM UserLog').all()) for (const lang of ['lt', 'ru', 'en']) assert.ok(dictionaries[lang]['users.action' + action], action);
  two.startTwoFactor(db, JONAS); db.pragma('foreign_keys=ON'); db.prepare('DELETE FROM User WHERE id=2').run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM UserTwoFactor WHERE userId=2').get().n, 0);
});
