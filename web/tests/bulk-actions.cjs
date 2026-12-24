const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-bulk-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
for (const id of [1, 2]) fixture.prepare("INSERT INTO Company (id, name, code, currencyCode, isDefault, createdAt, updatedAt) VALUES (?, ?, ?, 'EUR', 0, datetime('now'), datetime('now'))").run(id, 'Company ' + id, '30000000' + id);
fixture.close();
const jar = new Map([['active_company_id', '1']]);
const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: key => jar.has(key) ? { value: jar.get(key) } : undefined }) };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const letters = [];
let refuse = null;
const loadBefore = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'nodemailer') return { createTransport: () => ({ sendMail: async m => { if (refuse === m.to) throw new Error('down'); letters.push(m); return { accepted: [m.to], rejected: [], messageId: '<' + letters.length + '@test>' }; }, close() {} }) };
  return loadBefore.call(this, name, parent, isMain);
};
process.env.SMTP_ENCRYPTION_KEY = '1'.repeat(64);
const { getDb } = require('../src/lib/db.ts');
const auth = require('../src/lib/auth.ts');
const { openDocuments } = require('../src/lib/payments.ts');
const { pdfEntries } = require('../src/lib/invoice-bulk.ts');
const { zipStream } = require('../src/lib/zip-stream.ts');
const { translateServerError } = require('../src/lib/errors.ts');
const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
const api = p => require('../src/app/api/' + p + '/route.ts');
const send = (handler, body, id) => handler(new Request('http://localhost:3000/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });
db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(1,'o@example.test','Ona','x','admin',datetime('now'))").run();
jar.set('auth_session', auth.createSessionToken({ id: 1 }));
db.prepare("UPDATE Company SET taxMode='NON_VAT',isVatPayer=0").run();
const client = (id, email, company = 1) => db.prepare("INSERT INTO Client(id,companyId,name,email,createdAt,updatedAt) VALUES(?,?,?,?,datetime('now'),datetime('now'))").run(id, company, 'Pirkėjas ' + id, email);
client(1, 'vienas@example.test'); client(2, 'du@example.test; antras@example.test'); client(3, null);
let seq = 0;
const sell = async (clientId, saleDate = '2026-09-01') => { const r = await (await send(api('invoices').POST, { statusName: 'Neapmokėta', series: 'SF', number: String(++seq), saleDate, clientId, clientName: 'Pirkėjas ' + clientId, items: [{ itemName: 'x', quantity: 1, price: 100, vatRate: 0 }] })).json(); assert.ok(r.sale, JSON.stringify(r)); return r.sale; };
const preview = (ids, companyId = 1) => send(api('invoices/bulk-email').POST, { companyId, ids });
const mail = (r, requestId = require('node:crypto').randomUUID()) => send(api('invoices/[id]/email').POST, { to: r.to, subject: r.subject, text: r.text, lang: r.lang, requestId }, r.id);

test('the send list shows each letter, a missing address and what was sent before', async () => {
  const a = await sell(1), b = await sell(2), c = await sell(3);
  const first = await (await preview([a.id, b.id, c.id, a.id])).json();
  assert.equal(first.configured, false, 'no company mail settings yet');
  assert.deepEqual(first.rows.map(r => r.to), ['vienas@example.test', 'du@example.test', ''], 'first address only; each invoice once');
  assert.ok(first.rows.every(r => r.previous === null && r.subject.includes(r.number) && r.text));
  assert.equal(letters.length, 0, 'the list itself sends nothing');
  db.prepare("INSERT INTO CompanyMailSettings(companyId,enabled,host,port,secure,sender,username,passwordEncrypted) VALUES(1,1,'smtp.example.test',465,1,'a@example.test','','')").run();
  refuse = 'du@example.test';
  const sent = await mail(first.rows[0]); assert.equal(sent.status, 200, await sent.clone().text());
  assert.equal((await mail(first.rows[1])).status, 502);
  assert.equal(letters.length, 1); assert.equal(letters[0].to, 'vienas@example.test');
  const again = await (await preview([a.id, b.id, c.id])).json();
  assert.equal(again.configured, true);
  assert.deepEqual(again.rows.map(r => r.previous && [r.previous.sent, r.previous.to]), [[true, 'vienas@example.test'], [false, 'du@example.test'], null]);
});

test('the picked list is checked: company, size, content', async () => {
  const a = await sell(1);
  assert.equal((await preview([a.id], 2)).status, 409, 'the form belongs to another company');
  jar.set('active_company_id', '2');
  for (const p of ['invoices/bulk-email', 'invoices/bulk-pdf']) assert.equal((await send(api(p).POST, { companyId: 2, ids: [a.id] })).status, 404, p);
  jar.set('active_company_id', '1');
  for (const ids of [[], null, ['x'], [0], Array.from({ length: 201 }, (_, i) => i + 1)]) assert.equal((await preview(ids)).status, 400);
  assert.match(translateServerError('Vienu metu galima pasirinkti iki 200 sąskaitų', 'en'), /200 invoices/);
});

test('the PDFs go into one archive, one file per invoice', async () => {
  const doc = (id, number) => ({ id, number });
  const bytes = Buffer.from(await new Response(zipStream(pdfEntries([doc(1, 'SF 1'), doc(2, 'SF/1'), doc(3, 'SF 2')], async d => Buffer.from('pdf' + d.id)))).arrayBuffer());
  const text = bytes.toString('latin1');
  assert.deepEqual([...new Set(text.match(/Invoice-[\w-]+\.pdf/g))], ['Invoice-SF_1.pdf', 'Invoice-SF_1-2.pdf', 'Invoice-SF_2.pdf'], 'equal names are kept apart');
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 3);
  const a = await sell(1), b = await sell(2);
  const res = await send(api('invoices/bulk-pdf').POST, { companyId: 1, ids: [a.id, b.id] });
  assert.equal(res.headers.get('Content-Type'), 'application/zip');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString('latin1').match(/%PDF-/g).length, 2);
});

test('payment on a chosen date: posted on that date, never in the future or before the invoice', async () => {
  const a = await sell(1, '2026-09-10'), pay = body => send(api('invoices/[id]/payment-status').POST, body, a.id);
  assert.equal((await pay({ status: 'paid', date: '2026-09-01' })).status, 400);
  assert.equal((await pay({ status: 'paid', date: '2999-01-01' })).status, 400);
  assert.ok(openDocuments(db, 1).some(d => d.id === a.id && d.kind === 'SALE'), 'a refused payment leaves nothing behind');
  const done = await (await pay({ status: 'paid', date: '2026-09-15' })).json();
  assert.deepEqual(done.payments.map(p => [p.method, p.date, p.amount]), [['CASH', '2026-09-15', 100]]);
  assert.equal(db.prepare("SELECT date FROM GeneralEntry WHERE sourceType='SETTLEMENT' AND sourceId=?").get(done.payments[0].settlementId).date, '2026-09-15');
});
