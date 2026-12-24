const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-vies-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
fixture.close();

const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: () => undefined }) };
  if (name === 'next/navigation')
    return {
      redirect: url => {
        throw new Error('redirect:' + url);
      },
    };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    filename,
  );

const { getDb } = require('../src/lib/db.ts');
const { checkVies, viesHistory, viesNotes, splitVat } = require('../src/lib/vies.ts');
const { exportCompany, importCompanyPackage } = require('../src/lib/company-package.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id,name,code,vatCode,isVatPayer,taxMode,currencyCode,isDefault,createdAt,updatedAt) VALUES (1,'UAB Mokėtoja','300000001','LT100000000011',1,'STANDARD_VAT','EUR',0,datetime('now'),datetime('now')),(2,'MB Be PVM','300000002',NULL,0,'NON_VAT','EUR',0,datetime('now'),datetime('now'))").run();
const now = () => new Date('2026-12-10T10:00:00Z');
const failure = async p => { try { await p; } catch (e) { return e; } assert.fail('expected a refusal'); };

test('the code is split as VIES wants it; codes without an EU prefix are refused before asking', async () => {
  assert.deepEqual([splitVat('lv 4000-0000 000'), splitVat('100000000011'), splitVat('US123456'), splitVat('')], [{ country: 'LV', number: '40000000000' }, { country: 'LT', number: '100000000011' }, null, null]);
  let asked = 0;
  assert.equal((await failure(checkVies(db, 1, 'GB123456789', { fetcher: async () => { asked++; } }))).status, 400);
  assert.equal(asked, 0);
});

test('a VAT payer sends its own code and keeps the consultation number; another company asks without one', async () => {
  const sent = [];
  const fetcher = async b => { sent.push(b); return { valid: true, name: 'SIA PIRCEJS', address: '---', requestIdentifier: b.requesterNumber ? 'WAPIAAAA1' : '' }; };
  const c = await checkVies(db, 1, 'LV40000000000', { fetcher, now });
  assert.deepEqual([c.valid, c.name, c.address, c.consultationNumber, c.requesterVatCode, c.checkedAt], [1, 'SIA PIRCEJS', null, 'WAPIAAAA1', 'LT100000000011', '2026-12-10T10:00:00.000Z']);
  assert.equal((await checkVies(db, 2, 'LV40000000000', { fetcher, now })).consultationNumber, null);
  assert.deepEqual(sent, [{ countryCode: 'LV', vatNumber: '40000000000', requesterMemberStateCode: 'LT', requesterNumber: '100000000011' }, { countryCode: 'LV', vatNumber: '40000000000' }]);
  assert.equal(viesHistory(db, 1, 'LV 40000000000').length, 1, 'companies do not see each other');
});

test('no answer is an error and is not stored as "not valid"; a refused requester is retried without it', async () => {
  for (const fetcher of [async () => { throw new Error('offline'); }, async () => ({ actionSucceed: false, errorWrappers: [{ error: 'MS_UNAVAILABLE' }] }), async () => 'x']) assert.equal((await failure(checkVies(db, 1, 'DE111111111', { fetcher }))).status, 503);
  assert.equal((await failure(checkVies(db, 1, 'DE111111111', { fetcher: async () => ({ errorWrappers: [{ error: 'INVALID_INPUT' }] }) }))).status, 400);
  assert.deepEqual(viesHistory(db, 1, 'DE111111111'), []);
  const c = await checkVies(db, 1, 'DE111111111', { fetcher: async b => (b.requesterNumber ? { errorWrappers: [{ error: 'INVALID_REQUESTER_INFO' }] } : { valid: false, requestIdentifier: '' }), now });
  assert.deepEqual([c.valid, c.requesterVatCode], [0, null]);
});

test('the FR0564 draft warns about codes not checked since the start of the period or not valid', () => {
  const row = (country, vatCode) => ({ country, vatCode, customers: ['X'] });
  const rows = [row('LV', '40000000000'), row('DE', '111111111'), row('PL', '1234567890')];
  const notes = viesNotes(db, 1, rows, '2026-12-01');
  assert.equal(notes.length, 2); assert.match(notes[0], /DE111111111.*negaliojo/); assert.match(notes[1], /PL1234567890.*nepatikrintas/);
  assert.match(viesNotes(db, 1, rows.slice(0, 1), '2027-01-01')[0], /nepatikrintas/, 'an old check does not cover a later period');
});

test('the checks travel in the company package', () => {
  const r = importCompanyPackage(db, JSON.parse(JSON.stringify(exportCompany(db, 1))), { commit: true, name: 'Kopija', allowDuplicateCode: true });
  assert.deepEqual(r.problems, []);
  assert.equal(viesHistory(db, r.companyId, 'LV40000000000')[0].consultationNumber, 'WAPIAAAA1');
});
