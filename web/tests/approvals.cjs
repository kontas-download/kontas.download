const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-approvals-'));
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
const { getDb } = require('../src/lib/db.ts');
const auth = require('../src/lib/auth.ts');
const a = require('../src/lib/approvals/index.ts');
const { deleteUser } = require('../src/lib/users.ts');
const { exportCompany, importCompanyPackage } = require('../src/lib/company-package.ts');
const { purchaseListQuery } = require('../src/lib/purchases-period.ts');
const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
const api = p => require('../src/app/api/' + p + '/route.ts');
const send = (handler, method, body, context) => handler(new Request('http://localhost:3000/api/x', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), context);

const ONA = { id: 1, name: 'Ona' }, PETRAS = { id: 2, name: 'Petras' }, RASA = { id: 3, name: 'Rasa' };
for (const [u, role] of [[ONA, 'admin'], [PETRAS, 'accountant'], [RASA, 'accountant']]) db.prepare("INSERT INTO User(id,email,name,passwordHash,role,createdAt) VALUES(?,?,?,'x',?,datetime('now'))").run(u.id, `u${u.id}@example.test`, u.name, role);
const as = u => jar.set('auth_session', auth.createSessionToken(u));
let seq = 0;
const buy = async (price, over = {}) => { const r = await send(api('purchases').POST, 'POST', { companyId: 1, series: 'T', number: String(++seq), purchaseDate: '2026-11-10', clientName: 'UAB Tiekėjas', clientCode: '300000009', items: [{ itemName: 'Prekė', quantity: 1, price, vatRate: 0 }], ...over }); const d = await r.json(); assert.equal(r.status, 200, d.error); return d.purchase; };
const edit = (p, price, over = {}) => send(api('purchases/[id]').PUT, 'PUT', { series: p.series, number: p.number, purchaseDate: p.purchaseDate, clientName: p.clientName, clientCode: p.clientCode, items: [{ itemName: 'Prekė', quantity: 1, price, vatRate: 0 }], ...over }, { params: Promise.resolve({ id: String(p.id) }) }).then(r => r.json());
const talk = (p, u = ONA) => a.documentTalk(db, 1, u.id, 'PURCHASE', p.id);
const status = code => e => e.status === code;
let old;

test('without a route nothing waits; a route covers only purchases registered after it', async () => {
  as(ONA);
  old = await buy(900); assert.equal(old.approvalState, null);
  const route = await send(api('approvals').PUT, 'PUT', { companyId: 1, steps: [{ userId: 2, fromAmount: 0 }, { userId: 1, fromAmount: 500 }] });
  assert.equal(route.status, 200); assert.deepEqual((await route.json()).route.map(s => [s.name, s.fromAmount]), [['Petras', 0], ['Ona', 500]]);
  assert.equal(talk(old).state, null);
  const small = await buy(100), big = await buy(500);
  assert.equal(small.approvalState, 'PENDING'); assert.deepEqual(talk(small).steps.map(s => s.name), ['Petras']); assert.deepEqual(talk(big).steps.map(s => s.name), ['Petras', 'Ona']);
  await edit(old, 950); assert.equal(talk(old).state, null, 'an old purchase stays out');
  // Any way of registering a purchase is covered, and other companies are not.
  const direct = db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,sumWithVat,createdAt) VALUES(?,?, '2026-11-11', 700, datetime('now'))");
  assert.equal(a.approvalState(db, direct.run(1, 'XML-1').lastInsertRowid), 'PENDING'); assert.equal(a.approvalState(db, direct.run(2, 'XML-1').lastInsertRowid), null);
  const credit = db.prepare("INSERT INTO Purchase(companyId,number,purchaseDate,sumWithVat,docType,originalPurchaseId,createdAt) VALUES(1,'KS1','2026-11-12',-50,'KS',?,datetime('now'))").run(big.id).lastInsertRowid;
  assert.equal(a.approvalState(db, credit), null, 'a credit note needs no approval'); db.prepare('DELETE FROM Purchase WHERE id=?').run(credit);
});

test('steps go in order; only the person whose turn it is decides; a rejection needs a reason', async () => {
  const p = await buy(600), decide = (u, ok, text = '', sum = 600) => a.decide(db, 1, u, p.id, ok, text, sum);
  assert.deepEqual([talk(p, ONA).canDecide, talk(p, PETRAS).canDecide], [false, true]);
  assert.throws(() => decide(ONA, true), status(409)); assert.throws(() => decide(RASA, true), status(409));
  assert.throws(() => decide(PETRAS, true, '', 60), /pasikeitė/); assert.throws(() => decide(PETRAS, true, '', null), status(409));
  decide(PETRAS, true, 'Gauta'); assert.throws(() => decide(PETRAS, true), status(409));
  assert.equal(talk(p).state, 'PENDING'); assert.throws(() => decide(ONA, false, '  '), /priežastį/);
  decide(ONA, false, 'Per brangu'); assert.equal(talk(p).state, 'REJECTED'); assert.equal(talk(p).canDecide, false);
  a.restartApproval(db, 1, RASA, p.id, 'Suderinta'); assert.deepEqual(talk(p).steps.map(s => s.status), ['PENDING', 'PENDING']);
  assert.throws(() => a.restartApproval(db, 1, RASA, p.id, ''), status(409));
  decide(PETRAS, true); decide(ONA, true); assert.equal(talk(p).state, 'APPROVED');
  assert.deepEqual(talk(p).comments.map(c => [c.kind, c.authorName, c.text]), [['APPROVED', 'Petras', 'Gauta'], ['REJECTED', 'Ona', 'Per brangu'], ['RESTARTED', 'Rasa', 'Suderinta'], ['APPROVED', 'Petras', ''], ['APPROVED', 'Ona', '']]);
  // Changing what was agreed starts over; a note or an account does not.
  await edit(p, 600, { notes: 'pastaba' }); assert.equal(talk(p).state, 'APPROVED');
  const changed = await edit(p, 700); assert.equal(changed.purchase.approvalState, 'PENDING'); assert.deepEqual(talk(p).comments.at(-1).kind, 'RESTARTED');
  await edit(p, 700, { clientName: 'Kitas tiekėjas' }); assert.equal(talk(p).comments.filter(c => c.kind === 'RESTARTED').length, 2, 'nothing was decided, nothing to report');
  await edit(p, 100, { clientName: 'Kitas tiekėjas' }); assert.deepEqual(talk(p).steps.map(s => s.name), ['Petras']);
  // Approval says nothing to the books: the entries of a rejected purchase are there.
  assert.ok(db.prepare("SELECT COUNT(*) n FROM GeneralEntry WHERE sourceType='PURCHASE' AND sourceId=?").get(p.id).n > 0);
});

test('a changed route: waiting purchases follow it, agreements stay, finished ones are untouched', async () => {
  const waiting = await buy(800), done = await buy(50);
  a.decide(db, 1, PETRAS, waiting.id, true, '', 800); a.decide(db, 1, PETRAS, done.id, true, '', 50);
  a.saveApprovalRoute(db, 1, 1, [{ userId: 2 }, { userId: 3, fromAmount: 0 }]);
  assert.deepEqual(talk(waiting).steps.map(s => [s.name, s.status]), [['Petras', 'APPROVED'], ['Rasa', 'PENDING']]); assert.equal(talk(done).state, 'APPROVED');
  assert.equal(a.approvalQueue(db, 1, 3).find(r => r.id === waiting.id).mine, true);
  const audit = db.prepare("SELECT beforeJson b, afterJson a, actorId FROM AccountingAudit WHERE entity='ApprovalRoute' ORDER BY id DESC").get(); assert.match(audit.a, /Rasa/); assert.equal(audit.actorId, 1);
  for (const bad of [null, [{ userId: 2 }, { userId: 2 }], [{ userId: 99 }], [{ userId: 2, fromAmount: -1 }], Array(11).fill({ userId: 2 })]) assert.throws(() => a.saveApprovalRoute(db, 1, 1, bad), status(400));
  // An approver who leaves is disabled, not deleted, and the queue says whom it waits for.
  assert.equal(deleteUser(db, 1, 3).deleted, false); assert.equal(a.approvalQueue(db, 1, 1).find(r => r.id === waiting.id).waitingDisabled, true);
  a.saveApprovalRoute(db, 1, 1, [{ userId: 2 }]); assert.equal(talk(waiting).state, 'APPROVED');
  const last = await buy(10); a.saveApprovalRoute(db, 1, 1, []); assert.equal(talk(last).state, null); assert.equal((await buy(10)).approvalState, null);
});

test('comments: on sales and purchases, one deletes only one\'s own, they go with the document and into the package', async () => {
  const sale = Number(db.prepare("INSERT INTO Sale(companyId,series,number,saleDate,sumWithoutVat,vat,sumWithVat,createdAt) VALUES(1,'S','1','2026-11-01',10,0,10,datetime('now'))").run().lastInsertRowid);
  const other = Number(db.prepare("INSERT INTO Sale(companyId,series,number,saleDate,sumWithoutVat,vat,sumWithVat,createdAt) VALUES(2,'S','1','2026-11-01',10,0,10,datetime('now'))").run().lastInsertRowid);
  a.addComment(db, 1, ONA, 'SALE', sale, ' Klausimas '); a.addComment(db, 1, PETRAS, 'PURCHASE', old.id, 'Atsakymas');
  for (const [type, id, text, code] of [['SALE', other, 'x', 404], ['SALE', sale, ' ', 400], ['SALE', sale, 'x'.repeat(2001), 400], ['BANK', sale, 'x', 400], ['SALE', 'a', 'x', 400]]) assert.throws(() => a.addComment(db, 1, ONA, type, id, text), status(code));
  const [c] = a.documentTalk(db, 1, 1, 'SALE', sale).comments; assert.deepEqual([c.text, c.own], ['Klausimas', true]); assert.equal(a.documentTalk(db, 1, 2, 'SALE', sale).comments[0].own, false);
  assert.throws(() => a.deleteComment(db, 1, 2, c.id), status(404));
  const decision = db.prepare("SELECT id, userId FROM DocumentComment WHERE kind='APPROVED'").get(); assert.throws(() => a.deleteComment(db, 1, decision.userId, decision.id), status(404));
  const q = purchaseListQuery(1, null, null); assert.equal(db.prepare(q.sql).all(...q.args).find(r => r.id === old.id).commentCount, 1);
  const copy = importCompanyPackage(db, JSON.parse(JSON.stringify(exportCompany(db, 1))), { commit: true, name: 'Kopija', allowDuplicateCode: true }); assert.deepEqual(copy.problems, []);
  const cid = db.prepare("SELECT id FROM Company WHERE name='Kopija'").get().id;
  assert.deepEqual(db.prepare("SELECT c.authorName, c.text, c.userId FROM DocumentComment c JOIN Sale s ON s.id=c.sourceId AND s.companyId=c.companyId WHERE c.companyId=? AND c.sourceType='SALE'").all(cid), [{ authorName: 'Ona', text: 'Klausimas', userId: null }]);
  a.deleteComment(db, 1, 1, c.id); a.addComment(db, 1, ONA, 'SALE', sale, 'x'); db.prepare('DELETE FROM Sale WHERE id=?').run(sale);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM DocumentComment WHERE companyId=1 AND sourceType='SALE'").get().n, 0);
});

test('routes: session, role and form company', async () => {
  as(PETRAS); assert.equal((await send(api('approvals').PUT, 'PUT', { companyId: 1, steps: [] })).status, 403); assert.deepEqual((await (await api('approvals').GET()).json()).users, []);
  assert.equal((await send(api('document-comments').POST, 'POST', { companyId: 2, type: 'PURCHASE', id: old.id, action: 'comment', text: 'x' })).status, 409);
  assert.equal((await send(api('document-comments').POST, 'POST', { companyId: 1, type: 'PURCHASE', id: old.id, action: 'nope' })).status, 400);
  assert.equal((await (await send(api('document-comments').POST, 'POST', { companyId: 1, type: 'PURCHASE', id: old.id, action: 'comment', text: 'ok' })).json()).comments.at(-1).text, 'ok');
  assert.deepEqual(await (await api('approvals/counts').GET()).json(), { mine: 0 });
  jar.delete('auth_session');
  for (const r of [await api('approvals').GET(), await send(api('approvals').PUT, 'PUT', {}), await api('approvals/counts').GET(), await api('document-comments').GET(new Request('http://localhost:3000/?type=SALE&id=1')), await send(api('document-comments').POST, 'POST', {})]) assert.equal(r.status, 401);
});
