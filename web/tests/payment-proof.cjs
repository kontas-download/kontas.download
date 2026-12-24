const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const env = require('./helpers/recognition-env.cjs')('erp-proof-');
const { db, rec, src, pdf, extracted, extractedDoc, good } = env;
const proof = src('payment-proof.ts');
const fund = src('person-fund.ts');
const attach = src('purchase-document-attach.ts');
const archive = src('tax-archive.ts');
const pkg = src('company-package.ts');
after(() => { db.close(); fs.rmSync(env.temp, { recursive: true, force: true }); });

const refusal = fn => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(String(Math.random()))]);
async function purchase(number, paidBy, paidByName) {
  const id = await extractedDoc(1, extracted({ number, issueDate: '2026-12-01' }));
  return rec.confirmDocument(1, id, 7, good({ number, issueDate: '2026-12-01', paidBy, paidByName })).purchase;
}

test('a proof of payment is stored write-once and attached to the purchase at once: no queue, no recognition, no ledger change', async () => {
  const p = await purchase('PRF-1', 'PERSON', 'Ona Onaitė');
  const before = { ledger: db.prepare('SELECT COUNT(*) n FROM GeneralEntry').get().n, usage: db.prepare('SELECT COUNT(*) n FROM RecognitionUsage').get().n };
  assert.equal(fund.personFunds(db, 1).purchases.find(x => x.id === p.id).hasProof, false);
  const doc = proof.addPaymentProof(1, p.id, { buffer: png(), fileName: 'israsas.png', mimeType: 'image/png' }, 7);
  const row = db.prepare('SELECT * FROM PurchaseDocument WHERE id=?').get(doc.id);
  assert.deepEqual([row.status, row.purchaseId, row.role, row.paymentProof, row.confirmedBy], ['CONFIRMED', p.id, 'ATTACHMENT', 1, 7]);
  assert.match(row.sha256, /^[0-9a-f]{64}$/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM GeneralEntry').get().n, before.ledger);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM RecognitionUsage').get().n, before.usage);
  for (const status of ['NEW', 'EXTRACTED', 'FAILED']) assert.ok(!rec.listDocuments(1, status).some(d => d.id === doc.id), 'not waiting in the received documents queue');
  assert.equal(fund.personFunds(db, 1).purchases.find(x => x.id === p.id).hasProof, true);
  const listed = attach.withDocuments(db, 1, [{ id: p.id }])[0];
  assert.equal(listed.hasPaymentProof, true); assert.equal(listed.originalsCount, 2); assert.equal(listed.hasPaymentReceipt, false);
});

test('only a purchase paid from own funds takes a proof, only as a PDF or a picture, and the same file only once', async () => {
  const company = await purchase('PRF-2', 'COMPANY');
  assert.equal(refusal(() => proof.addPaymentProof(1, company.id, { buffer: pdf(), fileName: 'a.pdf' }, null)).status, 409);
  assert.equal(refusal(() => proof.addPaymentProof(1, 999999, { buffer: pdf(), fileName: 'a.pdf' }, null)).status, 404);
  assert.equal(refusal(() => proof.addPaymentProof(2, company.id, { buffer: pdf(), fileName: 'a.pdf' }, null)).status, 404, 'another company');
  const own = await purchase('PRF-3', 'PERSON', 'Ona Onaitė');
  const xml = Buffer.from('<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>1</ID></Invoice>');
  assert.equal(refusal(() => proof.addPaymentProof(1, own.id, { buffer: xml, fileName: 'a.xml' }, null)).status, 415);
  const file = pdf('same-statement');
  proof.addPaymentProof(1, own.id, { buffer: file, fileName: 'a.pdf', mimeType: 'application/pdf' }, null);
  assert.equal(refusal(() => proof.addPaymentProof(1, own.id, { buffer: file, fileName: 'a.pdf' }, null)).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM PurchaseDocument WHERE purchaseId=? AND paymentProof=1').get(own.id).n, 1);
});

test('the inspection archive names the proof, and the company package carries the mark', async () => {
  const p = await purchase('PRF-4', 'PERSON', 'Ona Onaitė');
  proof.addPaymentProof(1, p.id, { buffer: pdf(), fileName: 'israsas.pdf', mimeType: 'application/pdf' }, null);
  const rows = archive.planTaxArchive(1, '2026-12-01', '2026-12-01').register.filter(r => r.document === 'PRF-4');
  assert.deepEqual(rows.map(r => r.role), ['pagrindinis dokumentas', 'mokėjimo įrodymas']);
  assert.ok(rows[1].zipFile.includes('_mokejimo_irodymas'));
  const docs = pkg.exportCompany(db, 1).data.purchaseDocuments.filter(d => d.purchaseId === p.id);
  assert.deepEqual(docs.map(d => d.paymentProof ?? null).sort(), [1, null]);
});

test('the purchases and reimbursement screens offer the upload and show the missing proof', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  for (const f of ['app/purchases/PurchasesClient.tsx', 'app/purchases/reimbursements/ReimbursementsClient.tsx']) {
    assert.match(read(f), /PaymentProofButton/, f);
    assert.match(read(f), /docs\.proofMissing/, f);
  }
  assert.match(read('components/PaymentProofButton.tsx'), /\/payment-proof/);
});

test('the purchases help explains the proof of payment in every language', () => {
  const page = require('../src/lib/help/pages.ts').helpPages.find(p => p.slug === 'purchases');
  for (const [lang, word] of [['lt', 'Pridėti mokėjimo įrodymą'], ['ru', 'Pridėti mokėjimo įrodymą'], ['en', 'Add a proof of payment']]) assert.ok(JSON.stringify(page.text[lang]).includes(word), lang);
});
