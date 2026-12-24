const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { XMLParser, XMLValidator } = require('fast-xml-parser');
const { buildXlsx, excelDate, sheetNames } = require('../src/lib/xlsx.ts');
const { computeBalance, computePnl, balanceNet } = require('../src/lib/financial-statements-calc.ts');
const { balanceRows, pnlRows } = require('../src/lib/statement-rows.ts');

// Reads the archive by its central directory and checks every checksum.
function unzip(data) {
  const b = Buffer.from(data), end = b.length - 22, out = {};
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const packed = b.readUInt32LE(at + 20), nameLength = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42), name = b.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), raw = b.subarray(start, start + packed);
    const content = b.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(zlib.crc32(content), b.readUInt32LE(at + 16)); assert.equal(content.length, b.readUInt32LE(at + 24));
    out[name] = content.toString('utf8'); assert.equal(XMLValidator.validate(out[name]), true, name);
    at += 46 + nameLength;
  }
  return out;
}
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', trimValues: false, parseTagValue: false, isArray: n => ['row', 'c', 'sheet', 'xf'].includes(n) });
async function cells(sheet) {
  const files = unzip(await buildXlsx([sheet])), formats = parser.parse(files['xl/styles.xml']).styleSheet.cellXfs.xf.map(x => x.numFmtId + (x.fontId === '1' ? 'b' : ''));
  const out = {};
  for (const row of parser.parse(files['xl/worksheets/sheet1.xml']).worksheet.sheetData.row) for (const c of row.c ?? []) out[c.r] = c.is ? c.is.t['#text'] : [Number(c.v), formats[c.s]];
  return { out, xml: files['xl/worksheets/sheet1.xml'] };
}
const cols = (...keys) => keys.map(key => ({ header: key.toUpperCase(), key }));

test('numbers, dates and codes keep their kind', async () => {
  const { out, xml } = await cells({ name: 'S', columns: [...cols('date', 'code', 'qty', 'price', 'year', 'doc'), { header: 'SUM', key: 'sum', money: true }], total: { code: 'Iš viso', sum: 300.3 }, rows: [
    { date: '2026-12-24', code: '007', qty: 1.5, price: 0.12345, year: 2026, doc: '2026-01-01', sum: 100 },
    { date: null, code: '=1+1', qty: 2, price: 1, year: 2025, doc: 'SF-1', sum: 0.1 + 0.2 },
  ] });
  assert.deepEqual([out.A2, out.B2, out.C2, out.D2, out.E2, out.F2, out.G2], [[46380, '164'], '007', [1.5, '165'], [0.12345, '166'], [2026, '0'], '2026-01-01', [100, '165']]);
  assert.equal(out.A3, undefined); assert.equal(out.B3, '=1+1'); assert.doesNotMatch(xml, /<f>/); assert.deepEqual(out.G3, [0.3, '165']);
  assert.equal(out.B4, 'Iš viso'); assert.deepEqual(out.G4, [300.3, '165b']); assert.match(xml, /<autoFilter ref="A1:G3"\/>/, 'the total is not a part of the filter');
});

test('dates of Excel', () => {
  assert.equal(excelDate('1900-03-01'), 61); assert.equal(excelDate('2024-02-29'), 45351); assert.equal(excelDate('2026-12-24T00:00:00.000Z'), 46380);
  for (const bad of ['2026-02-30', '1899-12-31', '2026-1-1', '2026-12-24T10:00:00', '']) assert.equal(excelDate(bad), null);
});

test('awkward text, empty tables, titles and sheet names', async () => {
  const { out, xml } = await cells({ name: 'S', title: ['Ataskaita', '', '2026'], columns: cols('a'), rows: [{ a: 'UAB "A&B" <x>\u0000\u000b\ud800 ąžuolas 😀\nantra' }, { a: NaN }, { a: 'y'.repeat(40000) }] });
  assert.equal(out.A1, 'Ataskaita'); assert.equal(out.A2, '2026'); assert.equal(out.A4, 'A'); assert.equal(out.A6, undefined); assert.equal(out.A7.length, 32767);
  assert.match(xml, /UAB &quot;A&amp;B&quot; &lt;x&gt; ąžuolas 😀\nantra/); assert.match(xml, /ySplit="4"/);
  assert.doesNotMatch((await cells({ name: 'S', columns: cols('a'), rows: [] })).xml, /autoFilter/);
  assert.deepEqual(sheetNames(['A/B:C', 'a b c', '', 'x'.repeat(40), 'x'.repeat(40)]), ['A B C', 'a b c (2)', 'Sheet3', 'x'.repeat(31), 'x'.repeat(27) + ' (2)']);
  const wide = await cells({ name: 'S', columns: Array.from({ length: 28 }, (_, i) => ({ header: 'h' + i, key: 'k' + i })), rows: [{ k27: 5 }] }); assert.deepEqual(wide.out.AB2, [5, '0']);
});

test('the statements add up line by line', () => {
  const e = (debitAccount, creditAccount, amount) => ({ date: '2026-05-01', debitAccount, creditAccount, amount });
  const entries = [e('2410', '5001', 1000), e('6001', '2040', 300), e('6114', '4430', 50.5), e('6304', '4480', 100), e('6803', '2710', 7), e('2710', '3011', 2500), e('2300', '2710', 20), e('1200', '4000', 900)];
  const t = key => key, pnl = pnlRows(computePnl(entries, c => 'n' + c, '2026'), t), amount = (rows, item) => rows.find(r => r.item.trim() === 'statements.' + item).amount;
  const accounts = rows => Math.round(rows.filter(r => r.account).reduce((n, r) => n + r.amount * 100, 0)) / 100;
  assert.equal(accounts(pnl), amount(pnl, 'pnlBeforeTax')); assert.equal(amount(pnl, 'pnlCogs'), -300); assert.equal(amount(pnl, 'pnlBeforeTax'), 542.5);
  const d = computeBalance(balanceNet(entries), c => 'n' + c), balance = balanceRows(d, t), split = balance.findIndex(r => r.item === 'statements.bsTotalAssets');
  assert.equal(accounts(balance.slice(0, split)), amount(balance, 'bsTotalAssets')); assert.equal(amount(balance, 'bsTotalAssets'), amount(balance, 'bsTotalEL'));
  assert.equal(Math.round((accounts(balance.slice(split)) + amount(balance, 'excelOpenResult')) * 100) / 100, amount(balance, 'bsTotalEL'));
});

test('every column name of the exports exists in all three languages', () => {
  const { dictionaries } = require('../src/lib/i18n/messages/index.ts');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(f => f.isDirectory() ? walk(path.join(dir, f.name)) : f.name.endsWith('.tsx') ? [path.join(dir, f.name)] : []);
  const missing = new Set(); let checked = 0;
  for (const file of walk(path.join(__dirname, '../src/app'))) for (const [, key] of fs.readFileSync(file, 'utf8').matchAll(/header:\s*(?:t|tr)\('([\w.]+)'\)/g)) {
    checked++;
    for (const lang of ['lt', 'ru', 'en']) if (!dictionaries[lang][key]) missing.add(`${lang} ${key}`);
  }
  assert.ok(checked > 150, String(checked)); assert.deepEqual([...missing], []);
});
