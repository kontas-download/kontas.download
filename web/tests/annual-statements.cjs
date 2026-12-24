const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-annual-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
fixture.close();
const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: () => undefined }) };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);

const { getDb } = require('../src/lib/db.ts');
const forms = require('../src/lib/annual-statement-forms.ts');
const annual = require('../src/lib/annual-statements.ts');
const { annualDefinition, renderAnnualStatements } = require('../src/lib/annual-statement-pdf.ts');
const { companyKind } = require('../src/lib/company-kind.ts');
const { calendarEvents } = require('../src/lib/tax-calendar.ts');
const { prepareObligation } = require('../src/lib/tax-prepare.ts');
const { closeYear, yearCloseStatus } = require('../src/lib/year-close.ts');
const { pln204Draft } = require('../src/lib/pln204.ts');
const { exportCompany, importCompanyPackage } = require('../src/lib/company-package.ts');
const { computePnl } = require('../src/lib/financial-statements-calc.ts');
const { dictionaries } = require('../src/lib/i18n/messages/index.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
db.prepare("INSERT INTO Company (id,name,code,address,isVatPayer,taxMode,currencyCode,isDefault,createdAt,updatedAt) VALUES (1,'MB Pavyzdys','300000001','Vilniaus g. 1, Vilnius',0,'NON_VAT','EUR',0,datetime('now'),datetime('now')),(2,'UAB Kita','300000002',NULL,0,'NON_VAT','EUR',0,datetime('now'),datetime('now')),(3,'R. Pavardenio IĮ','300000003',NULL,0,'NON_VAT','EUR',0,datetime('now'),datetime('now'))").run();
let doc = 0;
const post = (date, debit, credit, amount, companyId = 1, sourceType = null) => db.prepare('INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,sourceType) VALUES(?,?,?,?,?,?,?)').run(companyId, date, `T${++doc}`, debit, credit, amount, sourceType);
const refuse = (fn, status) => assert.throws(fn, e => e.status === status, `expected ${status}`);
const TODAY = '2026-03-10';
const codes = (draft, level) => draft.checks.filter(c => !level || c.level === level).map(c => c.code);
const FILLED = { managerTitle: 'Vadovas', managerName: 'Vardenis Pavardenis', employees: '1', registeredOn: '2020-02-03', activity: 'Programavimo paslaugos.' };
const save = (year, extra = {}, companyId = 1) => annual.saveAnnual(db, companyId, { year, formSet: 'MB38', precision: 'EUR', details: FILLED, moves: {}, ...extra });

// 2024: contribution 1000, sales 5000.40, expenses 2000.15. 2025: sales 9000.45, cost 1000.25, wages 3000.10, fine 10.05, other income 100.
post('2024-02-01', '2710', '308', 1000); post('2024-06-01', '2410', '5001', 5000.4); post('2024-07-01', '6118', '4430', 2000.15);
post('2025-03-01', '2410', '5001', 9000.45); post('2025-03-02', '6001', '4430', 1000.25); post('2025-04-01', '6304', '4480', 3000.1);
post('2025-05-01', '6804', '4430', 10.05); post('2025-06-01', '2710', '5401', 100); post('2025-07-01', '2710', '2410', 4000);

test('forms: the lines are those of the official forms, in the same order and numbering', () => {
  assert.deepEqual(forms.BALANCE.MB38.map(l => l.no).filter(Boolean), ['A.', '1.', '2.', '3.', '4.', 'B.', '1.', '2.', '3.', '4.', 'C.', '1.', '2.', 'D.', 'E.', '1.', '2.']);
  assert.deepEqual(forms.BALANCE.MICRO.map(l => l.no).filter(Boolean), ['A.', '1.', '2.', 'B.', '1.', '2.', 'C.', 'D.', 'E.', 'F.', 'G.', '1.', '2.', 'H.']);
  assert.deepEqual([forms.INCOME.MB38.length, forms.INCOME.MICRO.length], [10, 15]);
  assert.equal(forms.INCOME.MB38[4].label.lt, 'Tipinės veiklos pelnas (nuostoliai)');
  for (const set of forms.FORM_SETS) for (const part of [forms.BALANCE, forms.INCOME]) {
    const ids = part[set].map(l => l.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const l of part[set]) for (const id of l.sum || []) assert.ok(ids.includes(id));
  }
});

test('forms: every account of the default chart has a line of its class', () => {
  const chart = db.prepare('SELECT code FROM ChartOfAccount').all().map(r => r.code).concat(['1237', '16000', '2060', '291', '309', '390', '401', '413', '4220', '491', '621', '6400', '6501', '6701', '61', '6900']);
  for (const set of forms.FORM_SETS) for (const code of chart.filter(c => /^[1-6]/.test(c))) {
    const f = forms.figures(set, 'CENT', new Map([ [code, 100] ]), /^[56]/.test(code) ? new Map([ [code, 100] ]) : new Map());
    assert.ok(f.accounts.every(a => a.line), `${set} ${code}`);
  }
  assert.equal(forms.figures('MB38', 'EUR', new Map([['99', 100]]), new Map()).accounts[0].line, null);
});

test('rounding: whole euro parts always add up to the rounded total', () => {
  assert.deepEqual(forms.roundParts({ a: 1040, b: 1040, c: 1040 }, 'EUR'), { a: 11, b: 10, c: 10 }); // 31.20
  assert.deepEqual(forms.roundParts({ a: -150, b: 1000 }, 'EUR'), { a: -1, b: 10 }); // 8.50 -> 9
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed; };
  for (let i = 0; i < 500; i++) {
    const parts = Object.fromEntries('abcdef'.split('').map(k => [k, (random() % 2_000_000) - 1_000_000]));
    const rounded = Object.values(forms.roundParts(parts, 'EUR')), total = Object.values(parts).reduce((a, b) => a + b, 0);
    assert.equal(rounded.reduce((a, b) => a + b, 0), Math.round(total / 100));
    Object.values(parts).forEach((v, k) => assert.ok(Math.abs(rounded[k] - v / 100) <= 1, `${v} -> ${rounded[k]}`));
  }
});

test('the statements of an MB: figures, comparative column and balance', () => {
  const d = annual.annualDraft(db, 1, 2025, TODAY);
  assert.equal(d.formSet, 'MB38');
  annual.saveAnnual(db, 1, { year: 2025, formSet: 'MB38', precision: 'CENT', details: FILLED, moves: {} });
  const v = annual.annualDraft(db, 1, 2025, TODAY).values;
  assert.deepEqual([v.P1, v.P2, v.P3, v.P4, v.P5, v.P6, v.P7, v.P8, v.P9, v.NET], [9000.45, -1000.25, 8000.2, -3000.1, 5000.1, 100, -10.05, 5090.05, 0, 5090.05]);
  assert.deepEqual([v.B2, v.B4, v.TA, v.C1, v.C2, v.E2, v.TE], [10000.85, 5100, 15100.85, 1000, 8090.3, 6010.55, 15100.85]);
  const p = annual.annualDraft(db, 1, 2025, TODAY).previous;
  assert.deepEqual([p.P1, p.NET, p.TA, p.TE], [5000.4, 3000.25, 6000.4, 6000.4]);
  save(2025);
  const whole = annual.annualDraft(db, 1, 2025, TODAY);
  assert.equal(whole.values.TA, 15101); assert.equal(whole.values.TE, 15101);
  assert.ok(Object.values(whole.values).every(Number.isInteger));
  assert.deepEqual(codes(whole, 'error'), []);
  assert.deepEqual(codes(whole, 'warning'), ['taxNotPosted', 'notLocked', 'previousNotApproved']);
  refuse(() => annual.annualDraft(db, 1, 'x'), 400);
});

test('a closed year shows the same income statement, also when closed through account 390 in another program', () => {
  const before = annual.annualDraft(db, 1, 2025, TODAY).values;
  post('2025-12-31', '5001', '390', 9000.45, 1, 'SITE_PRO_JOURNAL'); post('2025-12-31', '390', '6304', 3000.1, 1, 'SITE_PRO_JOURNAL');
  assert.deepEqual(annual.annualDraft(db, 1, 2025, TODAY).values, before);
  assert.equal(pln204Draft(db, 1, 2025).accounting.profitBeforeTax, 5090.05);
  db.prepare("DELETE FROM GeneralEntry WHERE sourceType='SITE_PRO_JOURNAL'").run();
  closeYear(db, 1, 2025, { transfer: true });
  assert.deepEqual(annual.annualDraft(db, 1, 2025, TODAY).values, before);
  db.prepare("DELETE FROM GeneralEntry WHERE sourceType IN ('YEAR_CLOSE','YEAR_CLOSE_TRANSFER')").run();
  // A year closed elsewhere has nothing left to close: no tax is suggested for it.
  post('2019-05-01', '2410', '5001', 700, 3); post('2019-12-31', '5001', '390', 700, 3);
  assert.equal(yearCloseStatus(db, 3, 2019).cit.suggested, 0);
});

test('income statement: other income and non-deductible expenses are part of the profit', () => {
  const e = (debitAccount, creditAccount, amount) => ({ date: '2025-01-01', debitAccount, creditAccount, amount });
  const pnl = computePnl([e('2410', '5001', 1000), e('2410', '5401', 100), e('2410', '5600', 10), e('6501', '4430', 50), e('6701', '4430', 5), e('621', '4430', 1), e('6400', '4430', 2)], c => c, '2025');
  assert.equal(pnl.otherRevenue.sum, 100); assert.equal(pnl.finIncome.sum, 10);
  assert.equal(pnl.profitBeforeTax, 1052);
});

test('checks: accounts without a line, balances on the wrong side and moving them', () => {
  post('2025-08-01', '99', '2710', 200, 2); post('2025-08-02', '4430', '2710', 50, 2); post('2025-08-03', '2710', '3011', 2500, 2);
  save(2025, { formSet: 'MICRO', details: { managerTitle: 'Vadovė', managerName: 'A', employees: '3' } }, 2);
  let d = annual.annualDraft(db, 2, 2025, TODAY);
  assert.deepEqual(codes(d, 'error'), ['unclassified']);
  assert.equal(d.checks[0].params.accounts, '99 (200.00)');
  assert.ok(annual.checkText(d.checks[0]).includes('99 (200.00)'));
  assert.equal(d.checks.find(c => c.code === 'oddSide').params.accounts, '4430 (50.00)');
  assert.equal(d.values.G2, -50);
  save(2025, { formSet: 'MICRO', details: { managerTitle: 'Vadovė', managerName: 'A', employees: '3' }, moves: { 'B:4430:D': 'B2', 'B:99:D': 'D', 'P:6118:D': 'P999' } }, 2);
  d = annual.annualDraft(db, 2, 2025, TODAY);
  assert.deepEqual(codes(d, 'error'), []);
  assert.deepEqual([d.values.B2, d.values.G2, d.values.D, d.values.TA, d.values.TE], [2300, 0, 2300, 2300, 2300]);
  assert.deepEqual(d.moves, { 'B:4430:D': 'B2', 'B:99:D': 'D' });
  // The key holds the side: a debt of the same account stays among the liabilities.
  assert.equal(forms.figures('MICRO', 'EUR', new Map([['4430', -5000]]), new Map(), d.moves).values.G2, 50);
  assert.ok(codes(annual.annualDraft(db, 2, 2026, TODAY), 'error').includes('yearNotOver'));
  save(2025, { details: FILLED }, 2);
  assert.ok(codes(annual.annualDraft(db, 2, 2025, TODAY), 'error').includes('companyWrongForm'));
  refuse(() => save(2025, { formSet: 'XX' }), 400); refuse(() => save(2025, { moves: { x: 'B2' } }), 400);
  refuse(() => save(2025, { details: { employees: 'daug' } }), 400); refuse(() => save(2025, { details: { preparedOn: '2026-02-31' } }), 400);
});

test('annual statements: limits of a very small company', () => {
  const warned = () => codes(annual.annualDraft(db, 2, 2025, TODAY)).includes('notMicro');
  const micro = employees => save(2025, { formSet: 'MICRO', details: { managerTitle: 'D', managerName: 'A', employees } }, 2);
  post('2025-09-01', '2710', '3011', 450000 - 2250, 2); micro('11');
  assert.equal(warned(), false); // assets exactly on the limit, only the employees above it
  post('2025-09-02', '2710', '3011', 1, 2);
  assert.equal(warned(), true); // 450001 and 11 employees
  micro('10'); assert.equal(warned(), false);
  post('2025-09-03', '2410', '5001', 900001, 2); assert.equal(warned(), true); // assets and revenue
});

test('approval keeps the figures; the next year takes its comparative column from them', () => {
  refuse(() => annual.approveAnnual(db, 1, { year: 2024, approvedOn: '2025-04-15' }, TODAY), 409); // not saved yet
  save(2024);
  refuse(() => annual.approveAnnual(db, 1, { year: 2024, approvedOn: '2024-12-31' }, TODAY), 400);
  refuse(() => annual.approveAnnual(db, 1, { year: 2024, approvedOn: '2026-03-11' }, TODAY), 400);
  annual.approveAnnual(db, 1, { year: 2024, approvedOn: '2025-04-15', approvalDocument: 'Narių susirinkimo protokolas Nr. 1' }, TODAY);
  refuse(() => save(2024), 409);
  let next = annual.annualDraft(db, 1, 2025, TODAY);
  assert.equal(next.previousFrom, 'APPROVED'); assert.equal(next.previous.P1, 5000);
  assert.deepEqual(codes(next), ['taxNotPosted', 'notLocked']);
  const late = post('2024-11-01', '2410', '5001', 500);
  next = annual.annualDraft(db, 1, 2025, TODAY);
  assert.equal(next.previous.P1, 5000); assert.ok(codes(next).includes('previousChanged'));
  const old = annual.annualDraft(db, 1, 2024, TODAY);
  assert.equal(old.values.P1, 5000); assert.ok(codes(old).includes('changedAfterApproval'));
  db.prepare('DELETE FROM GeneralEntry WHERE id=?').run(late.lastInsertRowid);
  // A new year starts with the signatories and the notes of the previous one.
  assert.equal(annual.annualDraft(db, 1, 2025, TODAY).details.managerName, 'Vardenis Pavardenis');
  db.prepare('DELETE FROM AnnualStatement WHERE companyId=1 AND year=2025').run();
  const fresh = annual.annualDraft(db, 1, 2025, TODAY).details;
  assert.equal(fresh.managerName, 'Vardenis Pavardenis'); assert.equal(fresh.employeesPrevious, '1'); assert.equal(fresh.employees, undefined);
  save(2025);
  annual.reopenAnnual(db, 1, { year: 2024 }); refuse(() => annual.reopenAnnual(db, 1, { year: 2024 }), 404);
  annual.approveAnnual(db, 1, { year: 2024, approvedOn: '2025-04-15', approvalDocument: 'Protokolas Nr. 1' }, TODAY);
});

test('annual statements: filing deadlines by legal form', () => {
  assert.deepEqual(['MB PAVYZDYS', 'Pavyzdys, MB', 'Mažoji bendrija „A“', 'UAB MBA', 'AB Lietuva', 'A. Ambio IĮ', 'Ąžuolas UAB', null].map(companyKind), ['MB', 'MB', 'MB', 'COMPANY', 'COMPANY', 'OTHER', 'COMPANY', 'OTHER']);
  assert.equal(annual.filingDue('MB', 2025, null), '2026-04-30');
  assert.equal(annual.filingDue('COMPANY', 2025, null), '2026-05-31');
  assert.equal(annual.filingDue('OTHER', 2025, null), null); assert.equal(annual.filingDue('OTHER', 2025, '2026-04-20'), '2026-05-20');
  for (const id of [1, 2, 3]) db.prepare("INSERT INTO CompanyObligation(companyId,code,enabled) VALUES(?,'FS',1)").run(id);
  const due = id => calendarEvents(db, id, '2026-01-01', '2026-12-31', TODAY).filter(e => e.code === 'FS').map(e => [e.periodEnd, e.dueNominal]);
  assert.deepEqual([due(1), due(2), due(3)], [[['2025-12-31', '2026-04-30']], [['2025-12-31', '2026-05-31']], []]);
  const prepared = prepareObligation(db, 1, 'FS', '2025-12-31', TODAY);
  assert.deepEqual([prepared.files, prepared.submit.system], [[], 'RC']);
  assert.ok(prepared.issues.some(i => i.text.includes('pelno mokestis neįregistruotas')));
});

test('PDF: the official form in Lithuanian, a draft mark until approved, no empty notes', async () => {
  const draft = annual.annualDraft(db, 1, 2025, TODAY), text = JSON.stringify(annualDefinition(draft));
  for (const part of ['MB Pavyzdys, įmonės kodas 300000001', '2025 M. GRUODŽIO 31 D. BALANSAS', 'AIŠKINAMASIS RAŠTAS', 'Vardenis Pavardenis', '(3\u00a0000)', 'PROJEKTAS', '38-ąjį verslo apskaitos standartą']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('Suteiktos garantijos'));
  // The renderer changes the nodes: the signatures of each page must be separate objects, and the notes are numbered without gaps.
  const lines = annualDefinition({ ...draft, details: { ...draft.details, activity: '', other: 'Kita.' } }), signed = lines.content.filter(c => c.unbreakable);
  assert.equal(signed.length, 6); assert.equal(new Set(signed).size, 6);
  assert.deepEqual([...JSON.stringify(lines).matchAll(/"(\d)\. (\p{L}+)/gu)].map(m => m[1] + m[2]), ['1Bendroji', '2Darbuotojai', '3Apskaitos', '4Kita']);
  const approved = JSON.stringify(annualDefinition(annual.annualDraft(db, 1, 2024, TODAY)));
  assert.ok(!approved.includes('PROJEKTAS')); assert.ok(approved.includes('PATVIRTINTA\\n2025 m. balandžio 15 d.\\nProtokolas Nr. 1'));
  assert.equal((await renderAnnualStatements(draft)).subarray(0, 4).toString(), '%PDF');
  const micro = JSON.stringify(annualDefinition({ ...annual.annualDraft(db, 2, 2025, TODAY), details: { managerLoans: 'Vadovui paskolų nesuteikta.' } }));
  assert.ok(micro.includes('Vadovui paskolų nesuteikta.')); assert.ok(!micro.includes('AIŠKINAMASIS'));
});

test('the statements travel with the company package; every check and field has a text', () => {
  const target = importCompanyPackage(db, JSON.parse(JSON.stringify(exportCompany(db, 1))), { commit: true, name: 'Kopija', allowDuplicateCode: true });
  const id = target.companyId;
  const rows = c => db.prepare('SELECT year,formSet,precision,details,moves,approvedOn,snapshot FROM AnnualStatement WHERE companyId=? ORDER BY year').all(c);
  assert.equal(rows(1).length, 2); assert.deepEqual(rows(id), rows(1));
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/annual-statements.ts'), 'utf8');
  let used = [...source.matchAll(/say\([^)]*?'(?:error|warning)'[^,]*, (?:[^']*')?(\w+)'/g)].map(m => m[1]);
  used = used.filter(code => /^[a-z]/.test(code)); // the form check chooses its code by the legal form
  assert.ok(used.length > 10);
  for (const lang of ['lt', 'ru', 'en']) {
    for (const code of [...used, 'mbOtherForm', 'companyWrongForm']) assert.ok(dictionaries[lang][`annual.check_${code}`], `${lang} ${code}`);
    for (const f of annual.FIELDS) assert.ok(dictionaries[lang][`annual.field_${f.key}`], `${lang} ${f.key}`);
  }
});
