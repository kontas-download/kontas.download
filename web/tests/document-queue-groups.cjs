const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const file = path.join(__dirname, '../src/lib/document-queue-groups.ts');
const mod = { exports: {} };
new Function('module', 'exports', ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(mod, mod.exports);
const { groupQueueByBatch, pluralCategory } = mod.exports;

const doc = (id, over = {}) => ({ id, batchId: null, sender: null, originalSender: null, receivedAt: `2026-12-0${(id % 9) + 1}T10:00:00Z`, children: [], ...over });
const child = (id, role) => ({ id, fileName: `f${id}.pdf`, role });

test('no batch: every row stays a single item in the same order', () => {
  const rows = [doc(5), doc(4), doc(3)];
  const items = groupQueueByBatch(rows);
  assert.deepEqual(items.map(i => i.kind), ['single', 'single', 'single']);
  assert.deepEqual(items.map(i => i.row.id), [5, 4, 3]);
});

test('one batch with 3 invoices, a receipt and an attachment: one block, children stay under their invoice', () => {
  const rows = [
    doc(20, { batchId: 'b1', sender: 'fwd@x.lt', originalSender: 'tiekejas@y.lt', children: [child(23, 'PAYMENT_RECEIPT')] }),
    doc(19, { batchId: 'b1', sender: 'fwd@x.lt', originalSender: 'tiekejas@y.lt', children: [child(24, 'ATTACHMENT')] }),
    doc(18, { batchId: 'b1', sender: 'fwd@x.lt', originalSender: 'tiekejas@y.lt' }),
  ];
  const [block] = groupQueueByBatch(rows);
  assert.equal(block.kind, 'batch');
  assert.equal(block.purchases, 3);
  assert.equal(block.files, 5);
  assert.equal(block.sender, 'tiekejas@y.lt', 'the original sender wins over the forwarding one');
  assert.deepEqual(block.rows.map(r => r.id), [20, 19, 18]);
  assert.deepEqual(block.rows[0].children.map(c => [c.id, c.role]), [[23, 'PAYMENT_RECEIPT']]);
  assert.deepEqual(block.rows[1].children.map(c => [c.id, c.role]), [[24, 'ATTACHMENT']]);
  assert.equal(groupQueueByBatch(rows).length, 1);
});

test('an unlinked document with a note stays a top-level row inside the block', () => {
  const rows = [doc(12, { batchId: 'b2', sender: 'a@b.lt' }), doc(11, { batchId: 'b2', sender: 'a@b.lt', pairNote: 'Gauti kartu' })];
  const [block] = groupQueueByBatch(rows);
  assert.equal(block.kind, 'batch');
  assert.equal(block.sender, 'a@b.lt');
  assert.deepEqual(block.rows.map(r => [r.id, r.pairNote ?? null]), [[12, null], [11, 'Gauti kartu']]);
  assert.equal(block.files, 2);
});

test('a filter that leaves one member gives a plain row, no block header', () => {
  const all = [doc(12, { batchId: 'b3' }), doc(11, { batchId: 'b3', status: 'CONFIRMED' })];
  const visible = all.filter(r => r.status !== 'CONFIRMED');
  const items = groupQueueByBatch(visible);
  assert.deepEqual(items.map(i => i.kind), ['single']);
});

test('a block sits where its newest member sorts; other rows keep their places', () => {
  const rows = [doc(30), doc(29, { batchId: 'bX' }), doc(28), doc(27, { batchId: 'bX' }), doc(26, { batchId: 'bY' }), doc(25, { batchId: 'bY' })];
  const items = groupQueueByBatch(rows);
  assert.deepEqual(items.map(i => (i.kind === 'single' ? i.row.id : i.batchId)), [30, 'bX', 28, 'bY']);
  assert.deepEqual(items[1].rows.map(r => r.id), [29, 27]);
});

test('received time of the block is the earliest member; plural categories follow the language', () => {
  const [block] = groupQueueByBatch([doc(2, { batchId: 'b', receivedAt: '2026-12-02T10:00:05Z' }), doc(1, { batchId: 'b', receivedAt: '2026-12-02T10:00:01Z' })]);
  assert.equal(block.receivedAt, '2026-12-02T10:00:01Z');
  assert.deepEqual([1, 3, 10, 21].map(n => pluralCategory(n, 'lt-LT')), ['one', 'few', 'other', 'one']);
  assert.deepEqual([1, 3, 5].map(n => pluralCategory(n, 'ru-RU')), ['one', 'few', 'many']);
  assert.deepEqual([1, 2].map(n => pluralCategory(n, 'en-GB')), ['one', 'other']);
});

test('the purchase count includes receipts without an invoice and unrecognized documents, and leaves out other files', () => {
  const rows = [
    doc(31, { batchId: 'b9', summary: { docKind: 'INVOICE' }, children: [child(35, 'PAYMENT_RECEIPT')] }),
    doc(32, { batchId: 'b9', summary: { docKind: 'OTHER' }, pairNote: 'Gauti kartu' }),
    doc(33, { batchId: 'b9', summary: { docKind: 'RECEIPT' } }),
    doc(34, { batchId: 'b9', summary: null }),
  ];
  const [block] = groupQueueByBatch(rows);
  assert.equal(block.purchases, 3);
  assert.equal(block.files, 5);
});
