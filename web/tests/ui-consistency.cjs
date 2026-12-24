// One look on every screen: page frame, text sizes, amounts and phone cards.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const src = path.join(__dirname, '../src');
const files = fs.readdirSync(src, { recursive: true }).map(String).filter(f => f.endsWith('.tsx')).map(f => [f.split(path.sep).join('/'), fs.readFileSync(path.join(src, f), 'utf8')]);
const offenders = (re, skip = () => false) => files.filter(([f, text]) => !skip(f) && re.test(text)).map(([f]) => f);
const printed = f => f.includes('ReconciliationClient'); // a printed A4 act with its own sizes

test('screens use the type scale and no heavy or italic text', () => {
  assert.deepEqual(offenders(/text-\[1[0-5]px\]/, printed), []);
  assert.deepEqual(offenders(/font-(black|extrabold)|className="[^"]*\bitalic\b/), []);
});

test('amounts are formatted by language, not with a fixed € prefix', () => assert.deepEqual(offenders(/€\$?\{/, printed), []));

test('every page frame has phone, tablet and desktop padding', () => assert.deepEqual(offenders(/className="p-8 max-w-/, f => f.endsWith('not-found.tsx')), []));

test('card labels follow the columns, also under spanning heads', () => {
  const mod = { exports: {} };
  new Function('module', 'exports', ts.transpileModule(fs.readFileSync(path.join(src, 'lib/table-cards.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(mod, mod.exports);
  assert.deepEqual(mod.exports.cellLabels([{ text: ' Data ', span: 1 }, { text: 'Likutis', span: 2 }, { text: 'Suma', span: 1 }]), ['Data', '', '', 'Suma']);
});

test('the overview and the invoice list decide "paid" by the same rule', () => {
  for (const page of ['app/page.tsx', 'app/invoices/page.tsx']) assert.match(fs.readFileSync(path.join(src, page), 'utf8'), /openDocuments\(db, companyId\)[\s\S]*(?:openIds|open)\.has\(s\.id\) \? 'Neapmokėta' : 'Apmokėta'/);
});

test('today is the date in Lithuania: after midnight the UTC date is still yesterday', () => {
  const m = { exports: {} };
  new Function('module', 'exports', ts.transpileModule(fs.readFileSync(path.join(src, 'lib/dates.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(m, m.exports);
  const { todayVilnius } = m.exports;
  assert.equal(todayVilnius(new Date('2026-12-31T22:30:00Z')), '2027-01-01');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
  assert.deepEqual(walk(src).filter(f => /new Date\(\)\.toISOString\(\)\.(slice\(0, ?10\)|split\('T'\))/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(src, f)), []);
});
