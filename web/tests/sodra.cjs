const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-sodra-'));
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
const s = require('../src/lib/sodra.ts');
const forms = require('../src/lib/sodra-forms.ts');
const runs = require('../src/lib/payroll-runs.ts');
const { prepareObligation } = require('../src/lib/tax-prepare.ts');
const { exportCompany, importCompanyPackage } = require('../src/lib/company-package.ts');
const official = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sodra-fields.json'), 'utf8'));

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
const now = "datetime('now')";
db.prepare(`INSERT INTO Company(id,name,code,address,phone,currencyCode,isDefault,createdAt,updatedAt) VALUES(1,'MB „Žalia & Ko“','300000001','Žalioji g. 1, Vilnius','+370 600 00000','EUR',1,${now},${now}),(2,'Kita','300000002',NULL,NULL,'EUR',0,${now},${now})`).run();

// A valid personal code for the given first ten digits.
const code = first => { for (let d = 0; d < 10; d++) if (s.personalCodeOk(first + d)) return first + d; throw new Error(first); };
const addEmployee = (name, extra = {}) => {
  const e = { personalCode: code('38001011' + String(10 + addEmployee.n++)), baseSalary: 2000, contractType: 'OPEN', pensionAccumulation: 0, startDate: '2025-01-02', endDate: null, employmentKind: 'EMPLOYMENT', accidentRate: 0.14, ...extra };
  return Number(db.prepare('INSERT INTO Employee(companyId,name,personalCode,baseSalary,contractType,pensionAccumulation,startDate,endDate,employmentKind,accidentRate) VALUES(1,?,?,?,?,?,?,?,?,?)')
    .run(name, e.personalCode, e.baseSalary, e.contractType, e.pensionAccumulation, e.startDate, e.endDate, e.employmentKind, e.accidentRate).lastInsertRowid);
};
addEmployee.n = 0;

// Reads a file back and checks it against the field lists of the official templates (docs/sodra).
function parse(xml, form) {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.equal(/FormDefId="([^"]+)"/.exec(xml)[1], official[form].formDefId);
  const pages = [...xml.matchAll(/<Page PageDefName="([^"]+)" PageNumber="(\d+)">\s*<Fields Count="(\d+)">([\s\S]*?)<\/Fields>/g)].map((m, i) => {
    assert.equal(Number(m[2]), i + 1);
    const pairs = [...m[4].matchAll(/<Field Name="([^"]+)"(?:\/>|>([^<]*)<\/Field>)/g)].map(f => [f[1], f[2] ?? '']);
    const fields = Object.fromEntries(pairs), spec = official[form].pages[m[1]];
    assert.equal(pairs.length, Number(m[3]));
    assert.equal(pairs.length, Object.keys(fields).length, 'unique names');
    // U1.1 and U1.2 are parts of the U1Group radio group; the structure description does not list them.
    assert.deepEqual(Object.keys(fields).sort(), Object.keys(spec).filter(k => !/^U1\.[12]_/.test(k)).sort(), m[1]);
    for (const [k, raw] of pairs) {
      const v = raw.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      if (!v) continue;
      if (spec[k].max) assert.ok(v.length <= spec[k].max, `${k}: ${v}`);
      if (spec[k].type === 'Decimal') assert.match(v, /^\d+(,\d+)?$/, k);
      if (spec[k].type === 'Date') assert.match(v, /^\d{4}-\d{2}-\d{2}$/, k);
      if (spec[k].upper) assert.equal(v, v.toLocaleUpperCase('lt'), k);
    }
    return { name: m[1], fields };
  });
  assert.equal(Number(/<Pages Count="(\d+)"/.exec(xml)[1]), pages.length);
  assert.deepEqual([...xml.matchAll(/<ListPage>([^<]+)</g)].map(m => m[1]), pages.map(p => p.name));
  return pages;
}
const errors = issues => issues.filter(i => i.level === 'error').map(i => i.code);
const codes = issues => issues.map(i => i.code);

test('the migration keeps the obligations and accepts SAM', () => {
  assert.equal(db.prepare("SELECT COUNT(*) n FROM AppMigration WHERE version='2026-12-sodra-v1'").get().n, 1);
  db.prepare("INSERT INTO CompanyObligation(companyId,code,enabled) VALUES(1,'SAM',1)").run();
  assert.throws(() => db.prepare("INSERT INTO CompanyObligation(companyId,code,enabled) VALUES(1,'X',1)").run(), /CHECK/);
});

test('SAM: blocked without data, then rows, rates, totals and pages from the posted run', () => {
  assert.deepEqual(errors(s.samDraft(db, 1, 2026, 11).issues), ['signatories', 'noRun']);
  s.saveSodraSettings(db, 1, { managerName: 'Vardė Vadovė', preparer: 'Vardė Vadovė, +37060000000' });
  assert.throws(() => s.saveSodraSettings(db, 1, { insurerCode: '12' }), /5–7/);
  const first = addEmployee('Jonas Jonaitis');
  addEmployee('Ona Onaitė', { pensionAccumulation: 1, baseSalary: 1777.77 });
  addEmployee('Petras Petraitis', { contractType: 'FIXED' });
  for (const n of ['A', 'B', 'C', 'D']) addEmployee(`Vardas${n} Pavardė${n}`, { baseSalary: 1500, accidentRate: n === 'A' ? null : 0.14 });
  addEmployee('Vadovas Paslaugų', { employmentKind: 'SERVICE', baseSalary: 500 });
  addEmployee('Išėjęs Darbuotojas', { endDate: '2026-11-20' });
  const run = runs.createRun(db, 1, 2026, 11, null);
  assert.deepEqual(errors(s.samDraft(db, 1, 2026, 11).issues), ['draftRun']);
  runs.postRun(db, 1, run, null);

  const draft = s.samDraft(db, 1, 2026, 11, '2026-12-05');
  assert.deepEqual(errors(draft.issues), []);
  assert.deepEqual(draft.issues.filter(i => i.code === 'service' || i.code === 'left').map(i => i.params.name).sort(), ['Išėjęs Darbuotojas', 'Vadovas Paslaugų']);
  assert.equal(draft.rows.length, 7);
  const row = name => draft.rows.find(r => r.name === name);
  // 12.52 + 6.98 + 1.31 + 0.14 + 0.16 + 0.16; pension accumulation adds 3, a fixed term contract 0.72.
  assert.deepEqual([row('Jonas Jonaitis').rate, row('Jonas Jonaitis').payment], [21.27, 425.4]);
  assert.deepEqual([row('Ona Onaitė').rate, row('Ona Onaitė').payment], [24.27, 431.46]);
  assert.equal(row('Petras Petraitis').rate, 21.99);

  assert.deepEqual(draft.issues.filter(i => i.code === 'accidentDefault').map(i => i.params.name), ['VardasA PavardėA']);

  const pages = parse(draft.file.content, 'SAM');
  assert.deepEqual(pages.map(p => p.name), ['SAM', 'SAM3SD', 'SAM3SD']);
  const t = pages[0].fields;
  assert.deepEqual([t.InsurerName, t.JuridicalPersonCode, t.CycleYear, t.CycleMonth, t.Appendixes2, t.Apdx2PageCount, t.Apdx2PersonCount, t.ApdxPageCountTotal, t.DocDate],
    ['MB „ŽALIA &amp; KO“', '300000001', '2026', '11', '1', '2', '7', '2', '']);
  assert.equal(t.Apdx2InsIncomeSum, '11777,77');
  const money = v => Math.round(Number(v.replace(',', '.')) * 100);
  assert.equal(money(pages[1].fields.PaymentPage) + money(pages[2].fields.PaymentPage), money(t.Apdx2PaymentSum));
  assert.deepEqual([pages[2].fields.RowNumber_1, pages[2].fields.PageNumber, pages[2].fields.PageTotal, pages[2].fields.PersonCode_2], ['7', '2', '2', '']);

  // The names are a guess until they are entered; a third word cannot be guessed at all.
  assert.ok(draft.issues.some(i => i.code === 'nameGuess' && i.params.first === 'Jonas'));
  db.prepare("UPDATE Employee SET name='Jonas Jonaitis Jonauskas' WHERE id=?").run(first);
  assert.deepEqual(errors(s.samDraft(db, 1, 2026, 11).issues), ['name']);
  s.saveEmployeeSodra(db, 1, { employeeId: first, firstName: 'Jonas', lastName: 'Jonaitis-Jonauskas' });
  assert.deepEqual(errors(s.samDraft(db, 1, 2026, 11).issues), []);

  // The tax calendar prepares the same file for EDAS.
  const prepared = prepareObligation(db, 1, 'SAM', '2026-11-30', '2026-12-05');
  assert.deepEqual([prepared.dueNominal, prepared.submit.system, prepared.files[0].name], ['2026-12-15', 'EDAS', 'SAM_2026-11.ffdata']);
  assert.ok(prepared.issues.some(i => /ne pagal darbo sutartį/.test(i.text)) && prepared.issues.every(i => !/[{}]/.test(i.text)));
});

test('SAM: a person above the annual ceiling is reported and left out', () => {
  const line = db.prepare("SELECT l.id, l.runId FROM PayrollRunLine l WHERE employeeName='Petras Petraitis'").get();
  db.prepare("UPDATE PayrollRun SET status='DRAFT' WHERE id=?").run(line.runId);
  db.prepare('UPDATE PayrollRunLine SET sodraBase=500 WHERE id=?').run(line.id);
  db.prepare("UPDATE PayrollRun SET status='POSTED' WHERE id=?").run(line.runId);
  const draft = s.samDraft(db, 1, 2026, 11);
  assert.ok(draft.issues.some(i => i.code === 'ceiling' && i.params.name === 'Petras Petraitis'));
  assert.equal(draft.rows.length, 6);
});

test('1-SD: due one working day before the start; contract types; foreigners', () => {
  assert.equal(s.startNoticeDue('2026-12-28'), '2026-12-23'); // Monday after the Christmas holidays
  assert.equal(s.startNoticeDue('2026-11-10'), '2026-11-09');
  const id = addEmployee('Nauja Naujokė', { startDate: '2026-12-28', contractType: 'FIXED' });
  const get = () => s.sodraEmployees(db, 1, '2026-12-20').find(e => e.id === id);
  assert.deepEqual(errors(get().start.issues), ['profession']);
  assert.equal(get().start.file, null);
  assert.equal(get().end, null);
  assert.equal(s.sodraEmployees(db, 1, '2027-06-01').find(e => e.id === id).start, null); // long past
  s.saveEmployeeSodra(db, 1, { employeeId: id, firstName: 'Nauja', lastName: 'Naujokė', professionCode: '2411', contractCode: '02' });
  let [p] = parse(get().start.file.content, '1-SD');
  assert.deepEqual([p.fields.InsuranceStartDate_1, p.fields.ReasonCode_1, p.fields.ReasonDetCode_1, p.fields.ReasonDetText_1, p.fields.ReasonDetTypeCode_1, p.fields.U1Group_1, p.fields.PersonBirthDate_1],
    ['2026-12-28', '01', '02', 'TERMINUOTA DARBO SUTARTIS', '', '1', '']);
  assert.equal([1, 2, 3, 4].map(n => p.fields[`PersonProfession_${n}_1`]).join(''), '2411');
  const foreign = { employeeId: id, firstName: 'Nauja', lastName: 'Naujokė', professionCode: '2411', contractCode: '081', foreigner: true };
  s.saveEmployeeSodra(db, 1, foreign);
  assert.deepEqual(errors(get().start.issues), ['birthDate']);
  s.saveEmployeeSodra(db, 1, { ...foreign, birthDate: '1990-05-06', foreignCode: '91234567890' });
  [p] = parse(get().start.file.content, '1-SD');
  assert.deepEqual([p.fields.ReasonDetCode_1, p.fields.ReasonDetText_1, p.fields.ReasonDetTypeCode_1, p.fields.U1Group_1, p.fields.PersonBirthDate_1, p.fields.PersonForeignCode_1],
    ['08', 'SEZONINIO DARBO SUTARTIS', '081', '2', '1990-05-06', '91234567890']);
  assert.ok(codes(get().start.issues).includes('foreigner'));
  for (const bad of [{ professionCode: '24' }, { contractCode: '09' }, { foreignCode: '123' }, { insuranceSeries: 'AB' }, { firstName: 'X' }, { endGround: '999.1.1' }, { endGround: 'OTHER' }, { endMonths: '1,234' }, { birthDate: '2026-02-30' }]) assert.throws(() => s.saveEmployeeSodra(db, 1, { employeeId: id, ...bad }), e => e.status === 400, JSON.stringify(bad));
  assert.throws(() => s.saveEmployeeSodra(db, 2, { employeeId: id }), e => e.status === 404);
});

test('2-SD: income of the last month, ground of dismissal and severance months', () => {
  assert.equal(s.endNoticeDue('2026-11-20'), '2026-11-23');
  const get = () => s.sodraEmployees(db, 1, '2026-11-20').find(e => e.name === 'Išėjęs Darbuotojas');
  const id = get().id, base = { employeeId: id, firstName: 'Išėjęs', lastName: 'Darbuotojas' };
  assert.deepEqual(errors(get().end.issues), ['ground', 'months']);
  s.saveEmployeeSodra(db, 1, { ...base, endGround: '57.1.1', endMonths: '1,5' });
  let [p] = parse(get().end.file.content, '2-SD');
  assert.deepEqual(['InsuranceEndDate_1', 'ReasonCode_1', 'ReasonDetCode_1', 'ReasonDetText_1', 'LawActArticle_1', 'LawActPart_1', 'LawActSubsection_1', 'CompensatedMonthsCount_1', 'InsIncomeSum_1', 'TaxRate_1', 'PaymentSum_1', 'InsIncomeTotal'].map(k => p.fields[k]),
    ['2026-11-20', '02', 'K01', 'DARBO KODEKSAS', '57', '1', '1', '1,5', '2000,00', '21,27', '425,40', '2000,00']);
  s.saveEmployeeSodra(db, 1, { ...base, endGround: '55.1.', endMonths: 0 });
  [p] = parse(get().end.file.content, '2-SD');
  assert.deepEqual([p.fields.LawActArticle_1, p.fields.LawActPart_1, p.fields.LawActSubsection_1, p.fields.CompensatedMonthsCount_1], ['55', '1', '', '0']);
  s.saveEmployeeSodra(db, 1, { ...base, endGround: 'OTHER', endLawName: 'Kitas įstatymas', endArticle: '7', endMonths: '0' });
  [p] = parse(get().end.file.content, '2-SD');
  assert.deepEqual([p.fields.ReasonDetCode_1, p.fields.ReasonDetText_1], ['K99', 'KITAS ĮSTATYMAS']);
  db.prepare("UPDATE Employee SET endDate='2026-12-10' WHERE id=?").run(id);
  assert.deepEqual(errors(get().end.issues), ['noFinalPay']);
});

test('the notice data travels with the company package', () => {
  const copy = importCompanyPackage(db, JSON.parse(JSON.stringify(exportCompany(db, 1))), { commit: true, name: 'Kopija', allowDuplicateCode: true }).companyId;
  assert.equal(s.sodraSettings(db, copy).managerName, 'Vardė Vadovė');
  const names = id => db.prepare('SELECT e.name, x.firstName, x.lastName, x.professionCode, x.endArticle FROM EmployeeSodra x JOIN Employee e ON e.id=x.employeeId AND e.companyId=x.companyId WHERE x.companyId=? ORDER BY e.name').all(id);
  assert.equal(names(copy).length, 3);
  assert.deepEqual(names(copy), names(1));
  assert.deepEqual(forms.LABOUR_CODE_GROUNDS.length, 64);
});

test('SAM is due on the 15th of the next month', () => {
  const { calendarEvents } = require('../src/lib/tax-calendar.ts');
  const events = calendarEvents(db, 1, '2026-12-01', '2027-01-31', '2026-12-05').filter(e => e.code === 'SAM');
  assert.deepEqual(events.map(e => [e.periodEnd, e.dueNominal]), [['2026-11-30', '2026-12-15'], ['2026-12-31', '2027-01-15']]);
});

test('notices are sent to EDAS per employee and date, SAM per month', async () => {
  process.env.SMTP_ENCRYPTION_KEY = 'a'.repeat(64);
  const filing = require('../src/lib/filing/index.ts');
  require('../src/lib/api-access.ts').saveCredential(db, 1, 'SODRA_EDAS', { username: 'u', password: 'p', environment: 'PRODUCTION' });
  let sent = 0, file = '';
  const post = async (url, headers, body) => { sent++; file = Buffer.from(/<document>([^<]+)</.exec(body)[1], 'base64').toString('utf8'); return { status: 200, text: '<docUID>U-' + sent + '</docUID>' }; };
  const ready = s.sodraEmployees(db, 1).filter(e => e.start?.file);
  assert.ok(ready.length > 0);
  const e = ready[0], entry = filing.filingEntry('1-SD', e.startDate, e.id);
  assert.equal((await filing.submitFiling(db, 1, null, entry, false, { post })).result, 'SUBMITTED');
  assert.equal(file, e.start.file.content);
  await assert.rejects(() => filing.submitFiling(db, 1, null, entry, false, { post }), /jau buvo siųstas/);
  assert.equal(filing.listAttempts(db, 1, { ...entry, employeeId: e.id + 1000 }).length, 0);
  await assert.rejects(() => filing.submitFiling(db, 1, null, { ...entry, periodEnd: '2020-01-01' }, false, { post }), /pasikeitė/);
  await assert.rejects(() => filing.submitFiling(db, 1, null, { code: 'SAM', periodEnd: '2020-01-31' }, false, { post }), /neparuoštas/);
  assert.equal(sent, 1);
  const sam = await filing.submitFiling(db, 1, null, { code: 'SAM', periodEnd: '2026-11-30' }, false, { post });
  assert.equal(sam.ref, 'U-2');
  assert.match(file, /SAM/);
});
