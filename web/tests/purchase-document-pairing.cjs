// An invoice and a receipt that arrive together (one e-mail, one multi-file upload) are paired and confirmed together.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const env = require('./helpers/recognition-env.cjs')('erp-pairing-');
const { db, rec, src, pdf, extracted, fake, good } = env;
const pairing = src('purchase-document-pairing.ts');
const inbox = src('document-inbox.ts');
const remote = src('document-remote.ts');
const share = src('share-target.ts');
const { openDocuments } = src('payments.ts');
after(() => { db.close(); fs.rmSync(env.temp, { recursive: true, force: true }); });
db.prepare("UPDATE Company SET taxMode='STANDARD_VAT' WHERE id IN (1,2)").run();

const row = id => db.prepare('SELECT * FROM PurchaseDocument WHERE id=?').get(id);
const batch = () => 'batch-' + crypto.randomUUID();
const receiptData = (over = {}) => extracted({
  docKind: 'RECEIPT', buyer: { name: null, code: null, vatCode: null }, number: null, issueDate: '2026-10-20',
  receipt: { cashRegisterNo: 'KA-7', receiptNo: '0045', time: '12:30', storeAddress: null }, payment: { method: 'CASH', cardLast4: null }, ...over,
});
// Stores and recognizes one document of a batch (the fake provider answers with `data`).
async function inBatch(batchId, data) {
  const stored = rec.storeDocument(1, { buffer: pdf(), fileName: 'd.pdf', mimeType: 'application/pdf', batchId });
  await rec.recognizeDocument(1, stored.id, fake(data));
  return stored.id;
}
const fact = (over = {}) => ({ kind: 'INVOICE', code: '300000001', vatCode: 'LT100000000011', name: 'UAB Tiekėjas', gross: 24.2, date: '2026-10-20', ...over });

test('pairing rule: supplier, gross within 0.01 and dates within 3 days', () => {
  const r = fact({ kind: 'RECEIPT' });
  assert.equal(pairing.pairMatches(fact(), r), true);
  assert.equal(pairing.pairMatches(fact(), { ...r, gross: 24.21 }), true);
  assert.equal(pairing.pairMatches(fact(), { ...r, gross: 24.5 }), false, 'amount differs');
  assert.equal(pairing.pairMatches(fact(), { ...r, date: '2026-10-23' }), true);
  assert.equal(pairing.pairMatches(fact(), { ...r, date: '2026-10-25' }), false, 'dates too far apart');
  assert.equal(pairing.pairMatches(fact(), { ...r, code: '999', vatCode: 'LT999', name: 'UAB Kitas' }), false, 'another supplier');
  assert.equal(pairing.pairMatches(fact(), { ...r, code: '', vatCode: '', name: 'uab tiekejas' }), true, 'no codes: the normalized name decides');
  assert.equal(pairing.pairMatches(fact(), { ...r, code: '999', vatCode: 'LT999' }), false, 'differing codes beat an equal name');
  assert.deepEqual(pairing.decidePairing([{ id: 1, facts: fact() }, { id: 2, facts: r }]), { links: [{ mainId: 1, childId: 2, role: 'PAYMENT_RECEIPT' }], noteIds: [] });
  const twoReceipts = pairing.decidePairing([{ id: 1, facts: fact() }, { id: 2, facts: r }, { id: 3, facts: r }]);
  assert.deepEqual([twoReceipts.links, twoReceipts.noteIds.sort()], [[], [1, 2, 3]]);
  assert.deepEqual(pairing.decidePairing([{ id: 1, facts: fact({ number: 'A1' }) }, { id: 2, facts: fact({ number: 'A2' }) }]), { links: [], noteIds: [] });
});

test('a receipt with its own number that does not name the invoice is a separate purchase (DeepSeek-like top-ups)', () => {
  const amounts = [10.6, 10.6, 2.12, 21.2, 2.12, 5.3, 21.2, 10.6];
  const items = amounts.map((gross, i) => ({ id: i + 1, facts: fact({ kind: i % 2 ? 'RECEIPT' : 'INVOICE', gross: 10.6, number: 'DS-' + (i + 1), date: '2026-11-2' + (i % 2) }) }));
  assert.deepEqual(pairing.decidePairing(items), { links: [], noteIds: [] });
  const inv = fact({ series: 'DS', number: '77' });
  const own = fact({ kind: 'RECEIPT', number: '5001' });
  assert.equal(pairing.pairMatches(inv, own), false);
  assert.equal(pairing.pairMatches(inv, { ...own, cashRegisterNo: 'KA-7' }), true, 'cash-register slip');
  assert.equal(pairing.pairMatches(inv, { ...own, number: '' }), true, 'numberless receipt');
  assert.equal(pairing.pairMatches(inv, { ...own, referenced: 'ds 77' }), true, 'names the invoice');
  assert.equal(pairing.pairMatches(inv, { ...own, series: 'DS', number: '77' }), true, 'own number equals the invoice number');
});

test('a recognized invoice and receipt of one batch are paired and hidden from the queue and the counts once', async () => {
  const b = batch();
  const before = rec.documentCounts(1);
  const inv = await inBatch(b, extracted({ number: 'PR-1' }));
  assert.equal(row(inv).batchId, b);
  assert.equal(rec.documentCounts(1).awaiting, before.awaiting + 1);
  const rcp = await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  assert.equal(row(rcp).pairedWithId, inv);
  assert.equal(row(rcp).pairNote, null);
  assert.equal(rec.documentCounts(1).awaiting, before.awaiting + 1, 'the paired receipt is not counted twice');
  const list = rec.listDocuments(1);
  assert.ok(list.some(d => d.id === inv && d.pairedReceipt?.id === rcp));
  assert.ok(!list.some(d => d.id === rcp), 'the receipt row is hidden while paired');
  assert.equal(pairing.pairingOf(1, inv).receipt.id, rcp);
  assert.equal(rec.previewDocument(1, inv).duplicates.some(d => d.kind === 'document' && d.id === rcp), false, 'the paired receipt is not a duplicate of its invoice');
  pairing.pairBatch(1, b); // idempotent
  assert.equal(row(rcp).pairedWithId, inv);
});

test('mismatching amount or supplier, and two receipts, are not paired and get the note', async () => {
  const amount = batch();
  const a1 = await inBatch(amount, extracted({ number: 'PR-2' }));
  const a2 = await inBatch(amount, receiptData({ totals: { net: 20, vat: 4.2, gross: 30 } }));
  pairing.pairBatch(1, amount);
  assert.equal(row(a2).pairedWithId, null);
  assert.equal(row(a1).pairNote, null, 'a receipt without a matching invoice is just a separate purchase: no note'); assert.equal(row(a2).pairNote, null);
  assert.ok(rec.listDocuments(1).some(d => d.id === a2), 'an unpaired receipt stays in the list');

  const supplier = batch();
  const s1 = await inBatch(supplier, extracted({ number: 'PR-3' }));
  const s2 = await inBatch(supplier, receiptData({ supplier: { name: 'UAB Kitas', code: '555', vatCode: null, address: null } }));
  pairing.pairBatch(1, supplier);
  assert.equal(row(s2).pairedWithId, null); assert.equal(row(s1).pairNote, null);

  const two = batch();
  const t1 = await inBatch(two, extracted({ number: 'PR-4' }));
  const t2 = await inBatch(two, receiptData());
  const t3 = await inBatch(two, receiptData());
  pairing.pairBatch(1, two);
  assert.deepEqual([row(t2).pairedWithId, row(t3).pairedWithId], [null, null]);
  assert.deepEqual([t1, t2, t3].map(i => row(i).pairNote), [pairing.BATCH_NOTE, pairing.BATCH_NOTE, pairing.BATCH_NOTE]);
});

test('confirming the invoice attaches the paired receipt: enrichment and the cash settlement', async () => {
  const b = batch();
  const inv = await inBatch(b, extracted({ number: 'PR-5' }));
  const rcp = await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  const out = pairing.confirmDocumentWithPair(1, inv, null, good({ number: 'PR-5' }));
  assert.equal(out.pairedReceipt.attached, true);
  const r = row(rcp);
  assert.equal(r.status, 'CONFIRMED'); assert.equal(r.role, 'PAYMENT_RECEIPT'); assert.equal(r.purchaseId, out.purchase.id); assert.equal(r.pairedWithId, null);
  const p = db.prepare('SELECT * FROM Purchase WHERE id=?').get(out.purchase.id);
  assert.deepEqual([p.paymentMethod, p.cashRegisterNo, p.receiptNo, p.documentTime], ['CASH', 'KA-7', '0045', '12:30']);
  assert.equal(openDocuments(db, 1).some(d => d.kind === 'PURCHASE' && d.id === out.purchase.id), false, 'the cash receipt settled the purchase');  // Seen live: after pairing, the review screen showed only the invoice. Both originals are listed for the viewer tabs.
  const both = pairing.pairingOf(1, inv).related;
  assert.deepEqual(both.map(d => [d.id, d.role]), [ [rcp, 'PAYMENT_RECEIPT'] ]);
  assert.ok(both[0].mimeType && both[0].fileName);
});

test('an invoice edited so that the receipt no longer matches leaves the receipt in the queue with the note', async () => {
  const b = batch();
  const inv = await inBatch(b, extracted({ number: 'PR-6' }));
  const rcp = await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  const edited = good({ number: 'PR-6', lines: [{ itemName: 'Popierius', quantity: 2, net: 25, vat: 5.25, gross: 30.25, vatRate: 21, taxCode: env.CODE }], totals: { net: 25, vat: 5.25, gross: 30.25 } });
  const out = pairing.confirmDocumentWithPair(1, inv, null, edited);
  assert.deepEqual([out.pairedReceipt.attached, out.pairedReceipt.reason], [false, 'MISMATCH']);
  const r = row(rcp);
  assert.equal(r.status, 'EXTRACTED'); assert.equal(r.purchaseId, null); assert.equal(r.pairedWithId, null); assert.equal(r.pairNote, pairing.BATCH_NOTE);
  assert.ok(rec.listDocuments(1).some(d => d.id === rcp), 'the receipt is back in the list');
});

test('unpair returns both documents to the queue and the decision sticks', async () => {
  const b = batch();
  const inv = await inBatch(b, extracted({ number: 'PR-7' }));
  const rcp = await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  const before = rec.documentCounts(1).awaiting;
  pairing.unpairDocument(1, inv);
  assert.equal(rec.documentCounts(1).awaiting, before + 1);
  assert.deepEqual([row(rcp).pairedWithId, row(rcp).batchId, row(inv).batchId], [null, null, null]);
  pairing.pairBatch(1, b);
  assert.equal(row(rcp).pairedWithId, null, 'not paired again');
  const out = pairing.confirmDocumentWithPair(1, inv, null, good({ number: 'PR-7' }));
  assert.equal(out.pairedReceipt, null);
  assert.throws(() => pairing.unpairDocument(1, inv), /pririšto/);
});

test('rejecting the invoice releases the receipt', async () => {
  const b = batch();
  const inv = await inBatch(b, extracted({ number: 'PR-8' }));
  const rcp = await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  rec.rejectDocument(1, inv);
  assert.equal(row(rcp).pairedWithId, null);
  assert.ok(rec.listDocuments(1).some(d => d.id === rcp));
});

test('a multi-file e-mail (IMAP and direct path share processMessage) gets one batchId and is paired', async () => {
  inbox.saveInboxSettings(1, { enabled: false, host: '', port: 993, secure: true, username: '', folder: 'INBOX', allowedSenders: 'tiekejas@example.com' });
  const store = new Map();
  remote.setDocumentR2({ get: k => store.get(k) ?? null, put: (k, d) => { store.set(k, d); }, remove: k => { store.delete(k); }, size: k => store.get(k)?.length ?? null, list: () => [] });
  const queue = [extracted({ number: 'PR-9' }), receiptData()];
  const deps = { recognize: async (companyId, id) => { await rec.recognizeDocument(companyId, id, fake(queue.shift())); } };
  const b = 'BND' + crypto.randomUUID().slice(0, 8);
  const mid = crypto.randomUUID();
  const part = (name, data) => [`--${b}`, `Content-Type: application/pdf; name="${name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${name}"`, '', data.toString('base64')];
  const head = ['From: Tiekejas <tiekejas@example.com>', 'To: saskaitos@imone.lt', 'Subject: Saskaita ir kvitas', `Message-ID: <${mid}@example.com>`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${b}"`, ''];
  const raw = Buffer.from([...head, ...part('saskaita.pdf', pdf()), ...part('kvitas.pdf', pdf()), `--${b}--`, ''].join('\r\n'));
  const key = `inbound/2026/11/${crypto.randomUUID()}.eml`;
  store.set(key, raw);
  const settings = rec.getRecognitionSettings(1);
  assert.ok(settings.enabled && settings.hasKey);
  const result = await inbox.ingestInbound(1, key, remote.rawR2(), deps);
  assert.equal(result.outcome, 'IMPORTED');
  const rows = db.prepare('SELECT * FROM PurchaseDocument WHERE batchId=? ORDER BY id').all(`<${mid}@example.com>`);
  assert.equal(rows.length, 2, 'both attachments share the Message-ID as their batch');
  assert.equal(rows[1].pairedWithId, rows[0].id);
  // A single attachment has no batch.
  const single = Buffer.from([...head.map(l => (l.startsWith('Message-ID') ? `Message-ID: <${crypto.randomUUID()}@example.com>` : l)), ...part('s.pdf', pdf()), `--${b}--`, ''].join('\r\n'));
  const key2 = `inbound/2026/11/${crypto.randomUUID()}.eml`;
  store.set(key2, single);
  await inbox.ingestInbound(1, key2, remote.rawR2(), { recognize: null });
  assert.equal(db.prepare('SELECT batchId FROM PurchaseDocument ORDER BY id DESC LIMIT 1').get().batchId, null);
});

test('a multi-file share is one batch; a single file has none', async () => {
  const file = () => new File([Buffer.from('%PDF-1.4 ' + crypto.randomUUID())], 'f.pdf', { type: 'application/pdf' });
  const paired = [];
  const deps = { store: input => rec.storeDocument(1, input), recognize: null, pair: id => paired.push(id) };
  const many = await share.processSharedFiles([file(), file()], 'a@example.org', deps);
  const batches = many.stored.map(id => row(id).batchId);
  assert.ok(batches[0] && batches[0] === batches[1]);
  assert.deepEqual(paired, [batches[0]]);
  const one = await share.processSharedFiles([file()], 'a@example.org', deps);
  assert.equal(row(one.stored[0]).batchId, null);
  assert.equal(paired.length, 1);
});

// ---------- manual pairing ----------
const stored = (companyId = 1) => rec.storeDocument(companyId, { buffer: pdf(), fileName: 'm.pdf', mimeType: 'application/pdf', batchId: null }).id;

test('manual pair: rules (open only, same company, no self, not already paired) and swap', async () => {
  const a = stored(), b = stored(), c = stored();
  assert.throws(() => pairing.pairManually(1, a, a), /pačiu savimi/);
  const other = stored(2);
  assert.throws(() => pairing.pairManually(1, a, other), /nerastas|nerasta/i, 'another company is not visible');
  pairing.pairManually(1, a, b);
  assert.equal(row(b).pairedWithId, a); assert.equal(row(b).pairManual, 1); assert.equal(row(a).pairedWithId, null);
  assert.throws(() => pairing.pairManually(1, c, b), /jau sujungtas/, 'a child belongs to one main document only');
  assert.throws(() => pairing.pairManually(1, b, c), /jau sujungtas/, 'a paired receipt cannot become an invoice');
  const rejected = stored(); rec.rejectDocument(1, rejected);
  assert.throws(() => pairing.pairManually(1, c, rejected), /neapdorotus/);
  // swap: the second document is the main one
  pairing.unpairDocument(1, a);
  pairing.pairManually(1, b, a);
  assert.equal(row(a).pairedWithId, b);
  const info = pairing.pairingOf(1, b);
  assert.equal(info.receipt.id, a);
});

test('manual pair: the receipt is attached on confirm without recognition data, and unpair works', () => {
  const inv = stored(), rcp = stored();
  pairing.pairManually(1, inv, rcp);
  const list = rec.listDocuments(1);
  assert.ok(list.some(d => d.id === inv && d.pairedReceipt?.id === rcp));
  assert.ok(!list.some(d => d.id === rcp));
  const out = pairing.confirmDocumentWithPair(1, inv, null, good({ number: 'MAN-1' }));
  assert.deepEqual([out.pairedReceipt.attached, out.pairedReceipt.manual], [true, true]);
  const r = row(rcp);
  assert.deepEqual([r.status, r.role, r.purchaseId, r.pairedWithId, r.pairManual], ['CONFIRMED', 'PAYMENT_RECEIPT', out.purchase.id, null, null]);

  const i2 = stored(), r2 = stored();
  pairing.pairManually(1, i2, r2);
  pairing.unpairDocument(1, r2);
  assert.deepEqual([row(r2).pairedWithId, row(r2).pairManual], [null, null]);
  assert.equal(pairing.confirmDocumentWithPair(1, i2, null, good({ number: 'MAN-2' })).pairedReceipt, null);
});

test('a manual pair survives a re-evaluation of its batch, and unpaired batch siblings are exposed', async () => {
  const b = batch();
  const s1 = rec.storeDocument(1, { buffer: pdf(), fileName: 's1.pdf', mimeType: 'application/pdf', batchId: b }).id;
  const s2 = rec.storeDocument(1, { buffer: pdf(), fileName: 's2.pdf', mimeType: 'application/pdf', batchId: b }).id;
  const list = rec.listDocuments(1);
  assert.deepEqual([s1, s2].map(id => list.find(d => d.id === id).batchId), [b, b]);
  assert.deepEqual(pairing.pairingOf(1, s1).siblings.map(s => s.id), [s2]);
  pairing.pairManually(1, s1, s2);
  pairing.pairBatch(1, b);
  assert.equal(row(s2).pairedWithId, s1, 'pairBatch leaves the manual pair alone');
  assert.deepEqual(pairing.pairingOf(1, s1).siblings, []);
});

test('the list marks an open pair, and a confirmed purchase with its payment receipt, as one unit', async () => {
  const b = batch();
  const inv = await inBatch(b, extracted({ number: 'PR-U1' }));
  const rcp = await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  let list = rec.listDocuments(1);
  assert.equal(list.some(d => d.id === rcp), false, 'the waiting receipt stays hidden');
  const open = list.find(d => d.id === inv).pair;
  assert.equal(open.kind, 'INVOICE'); assert.equal(open.other.id, rcp); assert.ok(open.other.fileName);
  assert.equal(list.find(d => d.id === inv).pairedReceipt.id, rcp);
  const out = pairing.confirmDocumentWithPair(1, inv, null, good({ number: 'PR-U1' }));
  list = rec.listDocuments(1);
  const invoiceRow = list.find(d => d.id === inv).pair, receiptRow = list.find(d => d.id === rcp).pair;
  assert.equal(invoiceRow.kind, 'INVOICE'); assert.equal(invoiceRow.other.id, rcp);
  assert.equal(receiptRow.kind, 'RECEIPT'); assert.equal(receiptRow.other.id, inv); assert.equal(receiptRow.other.number, 'PR-U1');
  assert.equal(list.find(d => d.id === inv).purchaseId, out.purchase.id);
  // A confirmed document without a receipt carries no pair.
  const lone = rec.storeDocument(1, { buffer: pdf(), fileName: 'x.pdf', mimeType: 'application/pdf' }).id;
  assert.equal(rec.listDocuments(1).find(d => d.id === lone).pair, null);
  assert.equal(pairing.pairingOf(1, inv).related.some(d => d.role === 'PAYMENT_RECEIPT'), true);
});

test('purchases list: originals count and the payment receipt flag, for the given purchases only', async () => {
  const attach = src('purchase-document-attach.ts');
  const b = batch();
  const inv = await inBatch(b, extracted({ number: 'PR-U2' }));
  await inBatch(b, receiptData());
  pairing.pairBatch(1, b);
  const out = pairing.confirmDocumentWithPair(1, inv, null, good({ number: 'PR-U2' }));
  const other = await inBatch(batch(), extracted({ number: 'PR-U3' }));
  const single = rec.confirmDocument(1, other, null, good({ number: 'PR-U3' })).purchase.id;
  const [paired] = attach.withDocuments(db, 1, [{ id: out.purchase.id }]);
  assert.equal(paired.originalsCount, 2); assert.equal(paired.hasPaymentReceipt, true);
  const [alone] = attach.withDocuments(db, 1, [{ id: single }]);
  assert.equal(alone.originalsCount, 1); assert.equal(alone.hasPaymentReceipt, false);
  assert.deepEqual(attach.withDocuments(db, 1, []), []);
});

// ---------- generalized grouping: several purchases in one batch, attachments ----------
const sup = n => ({ code: 'C' + n, vatCode: 'LT' + n, name: 'UAB Tiekejas ' + n });
const inv = (id, n, over = {}) => ({ id, facts: fact({ ...sup(n), series: 'AB', number: String(id), ...over }) });
const rcpt = (id, n, over = {}) => ({ id, facts: fact({ ...sup(n), kind: 'RECEIPT', ...over }) });
const other = (id, n, over = {}) => ({ id, facts: fact({ ...sup(n), kind: 'OTHER', gross: null, date: null, ...over }) });

test('grouping rule: 10 invoices of different suppliers are separate purchases without any note', () => {
  const items = Array.from({ length: 10 }, (_, i) => inv(i + 1, i + 1));
  assert.deepEqual(pairing.decidePairing(items), { links: [], noteIds: [] });
});

test('grouping rule: 3 invoices and their 3 receipts make 3 pairs', () => {
  const items = [inv(1, 1, { gross: 10 }), inv(2, 2, { gross: 20 }), inv(3, 3, { gross: 30 }), rcpt(4, 3, { gross: 30 }), rcpt(5, 1, { gross: 10 }), rcpt(6, 2, { gross: 20 })];
  const out = pairing.decidePairing(items);
  assert.deepEqual(out.links.map(l => [l.mainId, l.childId, l.role]).sort(), [[1, 5, 'PAYMENT_RECEIPT'], [2, 6, 'PAYMENT_RECEIPT'], [3, 4, 'PAYMENT_RECEIPT']]);
  assert.deepEqual(out.noteIds, []);
});

test('grouping rule: an ambiguous receipt is not paired and only the documents involved get the note', () => {
  const out = pairing.decidePairing([inv(1, 1), inv(2, 1, { number: '2' }), rcpt(3, 1), inv(4, 9, { gross: 5 })]);
  assert.deepEqual(out.links, []);
  assert.deepEqual(out.noteIds.sort(), [1, 2, 3]);
});

test('grouping rule: a delivery note referencing the invoice number, or the only invoice of its supplier, is an attachment', () => {
  const byRef = pairing.decidePairing([inv(1, 1, { series: 'AB', number: '123' }), inv(2, 1, { series: 'AB', number: '124' }), other(3, 1, { referenced: 'ab-123' })]);
  assert.deepEqual(byRef, { links: [{ mainId: 1, childId: 3, role: 'ATTACHMENT' }], noteIds: [] });
  const byNumber = pairing.decidePairing([inv(1, 1, { series: 'AB', number: '123' }), inv(2, 1, { series: 'AB', number: '124' }), other(3, 1, { series: 'AB', number: '124' })]);
  assert.deepEqual(byNumber.links, [{ mainId: 2, childId: 3, role: 'ATTACHMENT' }]);
  const onlyOne = pairing.decidePairing([inv(1, 1), inv(2, 2), other(3, 2)]);
  assert.deepEqual(onlyOne, { links: [{ mainId: 2, childId: 3, role: 'ATTACHMENT' }], noteIds: [] });
});

test('grouping rule: another document without a reference next to two invoices of its supplier gets the note alone', () => {
  const out = pairing.decidePairing([inv(1, 1), inv(2, 1, { number: '2' }), other(3, 1), inv(4, 2)]);
  assert.deepEqual(out, { links: [], noteIds: [3] });
  assert.deepEqual(pairing.decidePairing([other(1, 1)]), { links: [], noteIds: [] }, 'nothing to attach to: no note');
});

test('grouping rule: a second copy of the same invoice is an attachment of the first', () => {
  const out = pairing.decidePairing([inv(1, 1, { number: '77' }), inv(2, 1, { number: '77' }), inv(3, 2, { number: '77' })]);
  assert.deepEqual(out, { links: [{ mainId: 1, childId: 2, role: 'ATTACHMENT' }], noteIds: [] });
});

const otherData = (over = {}) => extracted({ docKind: 'OTHER', totals: { net: null, vat: null, gross: null }, lines: [], vatBreakdown: [], number: null, ...over });

test('a batch with a receipt and an attachment: confirm attaches both with their roles', async () => {
  const b = batch();
  const main = await inBatch(b, extracted({ number: 'GR-1' }));
  const rcp = await inBatch(b, receiptData());
  const note = await inBatch(b, otherData({ referencedDocument: 'GR-1' }));
  pairing.pairBatch(1, b);
  assert.deepEqual([row(rcp).pairedWithId, row(rcp).pairRole, row(note).pairedWithId, row(note).pairRole], [main, 'PAYMENT_RECEIPT', main, 'ATTACHMENT']);
  const info = pairing.pairingOf(1, main);
  assert.equal(info.receipt.id, rcp);
  assert.deepEqual(info.attachments.map(a => a.id), [note]);
  assert.deepEqual(info.children.map(c => c.role), ['PAYMENT_RECEIPT', 'ATTACHMENT']);
  const list = rec.listDocuments(1);
  assert.ok(!list.some(d => d.id === rcp || d.id === note), 'both children are hidden while waiting');
  const out = pairing.confirmDocumentWithPair(1, main, null, good({ number: 'GR-1' }));
  assert.equal(out.pairedReceipt.attached, true);
  assert.deepEqual(out.pairedAttachments.map(a => [a.receiptId, a.attached]), [ [note, true] ]);
  assert.deepEqual([row(note).status, row(note).role, row(note).purchaseId, row(note).pairedWithId, row(note).pairRole], ['CONFIRMED', 'ATTACHMENT', out.purchase.id, null, null]);
  assert.equal(row(rcp).role, 'PAYMENT_RECEIPT');
});

test('a batch of several purchases: each invoice pairs with its own receipt and nothing is noted', async () => {
  const b = batch();
  const mk = (n, gross) => extracted({ number: 'MP-' + n, supplier: { name: 'UAB S' + n, code: 'S' + n, vatCode: null, address: null }, totals: { net: gross, vat: 0, gross } });
  const i1 = await inBatch(b, mk(1, 11)), i2 = await inBatch(b, mk(2, 22)), i3 = await inBatch(b, mk(3, 33));
  const r2 = await inBatch(b, receiptData({ supplier: { name: 'UAB S2', code: 'S2', vatCode: null, address: null }, totals: { net: 22, vat: 0, gross: 22 } }));
  pairing.pairBatch(1, b);
  assert.deepEqual([row(r2).pairedWithId, row(i1).pairNote, row(i2).pairNote, row(i3).pairNote, row(r2).pairNote], [i2, null, null, null, null]);
});

test('unpair separates one child of a main document and keeps the others', async () => {
  const b = batch();
  const main = await inBatch(b, extracted({ number: 'GR-2' }));
  const rcp = await inBatch(b, receiptData());
  const note = await inBatch(b, otherData({ referencedDocument: 'GR-2' }));
  pairing.pairBatch(1, b);
  pairing.unpairDocument(1, note);
  assert.deepEqual([row(note).pairedWithId, row(note).pairRole, row(note).batchId], [null, null, null]);
  assert.equal(row(rcp).pairedWithId, main);
  assert.equal(row(main).batchId, b, 'the main document keeps its batch while it has a child');
  pairing.unpairDocument(1, rcp);
  assert.deepEqual([row(main).batchId, row(rcp).batchId], [null, null]);
  assert.throws(() => pairing.unpairDocument(1, main), /pririšto/);
});

test('a manual group with several children survives pairBatch', async () => {
  const b = batch();
  const s = n => rec.storeDocument(1, { buffer: pdf(), fileName: n + '.pdf', mimeType: 'application/pdf', batchId: b }).id;
  const main = s('m'), c1 = s('c1'), c2 = s('c2');
  pairing.pairManually(1, main, c1);
  pairing.pairManually(1, main, c2, 'ATTACHMENT');
  assert.throws(() => pairing.pairManually(1, main, c2, 'ATTACHMENT'), /jau sujungtas/);
  assert.throws(() => pairing.pairManually(1, main, c1, 'BAD'), /paskirtis/);
  pairing.pairBatch(1, b);
  assert.deepEqual([row(c1).pairedWithId, row(c1).pairRole, row(c2).pairedWithId, row(c2).pairRole], [main, 'PAYMENT_RECEIPT', main, 'ATTACHMENT']);
  const out = pairing.confirmDocumentWithPair(1, main, null, good({ number: 'MAN-3' }));
  assert.deepEqual([out.pairedReceipt.attached, out.pairedReceipt.manual, out.pairedAttachments.map(a => a.attached)], [true, true, [true]]);
});

test('a legacy child row without pairRole is a payment receipt', () => {
  const main = stored(), child = stored();
  db.prepare('UPDATE PurchaseDocument SET pairedWithId=?, pairRole=NULL WHERE id=?').run(main, child);
  const info = pairing.pairingOf(1, main);
  assert.deepEqual([info.receipt.id, info.attachments.length, info.children[0].role], [child, 0, 'PAYMENT_RECEIPT']);
  const out = pairing.confirmDocumentWithPair(1, main, null, good({ number: 'LEG-1' }));
  assert.equal(out.pairedReceipt.role, 'PAYMENT_RECEIPT');
  assert.equal(row(child).role, 'PAYMENT_RECEIPT');
});

test('a mixed e-mail: several purchases with receipts and attachments, and the ambiguity of a second invoice of the same supplier', async () => {
  const supplier = (n) => ({ name: 'UAB Mix ' + n, code: 'MX' + n, vatCode: null, address: null });
  const money = g => ({ totals: { net: g, vat: 0, gross: g } });
  const build = async (withSecondX) => {
    const b = batch();
    const ids = {};
    ids.a = await inBatch(b, extracted({ number: 'A-1', supplier: supplier('X'), ...money(40) }));
    ids.aReceipt = await inBatch(b, receiptData({ supplier: supplier('X'), ...money(40) }));
    ids.aNote = await inBatch(b, otherData({ supplier: supplier('X'), referencedDocument: 'A-1' }));
    ids.aPhoto = await inBatch(b, otherData({ supplier: supplier('X') }));
    ids.b = await inBatch(b, extracted({ number: 'B-1', supplier: supplier('Y'), ...money(15) }));
    ids.c = await inBatch(b, extracted({ number: 'C-1', supplier: supplier('Z'), ...money(33) }));
    ids.cReceipt = await inBatch(b, receiptData({ supplier: supplier('Z'), ...money(33) }));
    if (withSecondX) ids.a2 = await inBatch(b, extracted({ number: 'A-2', supplier: supplier('X'), ...money(70) }));
    pairing.pairBatch(1, b);
    return ids;
  };
  const link = id => [row(id).pairedWithId, row(id).pairRole];
  const notes = ids => Object.entries(ids).filter(([, id]) => row(id).pairNote).map(([k]) => k);

  const one = await build(false);
  assert.deepEqual(link(one.aReceipt), [one.a, 'PAYMENT_RECEIPT']);
  assert.deepEqual(link(one.aNote), [one.a, 'ATTACHMENT']);
  assert.deepEqual(link(one.aPhoto), [one.a, 'ATTACHMENT'], 'the only invoice of its supplier');
  assert.deepEqual(link(one.cReceipt), [one.c, 'PAYMENT_RECEIPT']);
  assert.deepEqual([link(one.b), link(one.a), link(one.c)], [[null, null], [null, null], [null, null]]);
  assert.deepEqual(notes(one), []);
  const out = pairing.confirmDocumentWithPair(1, one.a, null, good({ number: 'A-1', supplier: { name: 'UAB Mix X', code: 'MXX', vatCode: '', address: '', create: true }, lines: [{ itemName: 'Popierius', quantity: 1, net: 40, vat: 0, gross: 40, vatRate: 0, taxCode: env.CODE }], totals: { net: 40, vat: 0, gross: 40 } }));
  assert.equal(out.pairedReceipt.attached, true); assert.equal(out.pairedAttachments.length, 2);
  const docs = db.prepare("SELECT id, role FROM PurchaseDocument WHERE purchaseId=? ORDER BY id").all(out.purchase.id);
  assert.equal(docs.length, 4, 'the invoice and its 3 attached documents');
  assert.deepEqual(docs.filter(d => d.role !== 'PRIMARY' && d.role !== null).map(d => d.role).sort(), ['ATTACHMENT', 'ATTACHMENT', 'PAYMENT_RECEIPT']);
  for (const id of [one.b, one.c, one.cReceipt]) assert.notEqual(row(id).status, 'CONFIRMED');
  assert.equal(row(one.cReceipt).pairedWithId, one.c, 'purchase C stays untouched in the queue');

  const two = await build(true);
  assert.deepEqual(link(two.aNote), [two.a, 'ATTACHMENT'], 'the numbered delivery note still goes to A-1');
  assert.deepEqual(link(two.aPhoto), [null, null]);
  assert.deepEqual(link(two.aReceipt), [two.a, 'PAYMENT_RECEIPT']);
  assert.deepEqual(notes(two), ['aPhoto']);
});

test('listDocuments gives every main document its open linked children with their roles (for the batch block of the queue)', () => {
  const inv = stored(), rcp = stored(), att = stored(), lone = stored();
  pairing.pairManually(1, inv, rcp);
  db.prepare("UPDATE PurchaseDocument SET pairedWithId=?, pairRole='ATTACHMENT' WHERE id=?").run(inv, att);
  const list = rec.listDocuments(1);
  const main = list.find(d => d.id === inv);
  assert.deepEqual(main.children.map(c => [c.id, c.role]).sort((a, b) => a[0] - b[0]), [[rcp, 'PAYMENT_RECEIPT'], [att, 'ATTACHMENT']]);
  assert.deepEqual(list.find(d => d.id === lone).children, []);
  assert.ok(!list.some(d => d.id === rcp || d.id === att), 'children are not top-level rows');
});
