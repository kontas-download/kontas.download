const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const env = require('./helpers/recognition-env.cjs')('erp-recognition-progress-');
const { db, rec, src, extracted, pdf } = env;
const pollinations = src('recognition/provider-pollinations.ts');
const { provider } = pollinations;
pollinations.RETRY_DELAYS_MS.splice(0, pollinations.RETRY_DELAYS_MS.length, 0, 0);
const { RecognitionError } = src('recognition/types.ts');
const { migratePurchaseDocuments } = src('purchase-document-schema.ts');
const { RECOGNITION_PATTERNS } = src('recognition-messages.ts');
const realFetch = global.fetch;
const realInfo = console.info;
after(() => { global.fetch = realFetch; console.info = realInfo; db.close(); fs.rmSync(env.temp, { recursive: true, force: true }); });

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const full = () => ({ ...extracted(), suggestedAccount: null, referencedDocument: null });
const okReply = { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(full()) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), text: async () => '' };
const timeoutError = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
function captureInfo() {
  const lines = [];
  console.info = (...args) => { lines.push(args.join(' ')); };
  return { lines, stop: () => { console.info = realInfo; } };
}
const row = () => rec.storeDocument(1, { buffer: pdf(), fileName: 'a.pdf', mimeType: 'application/pdf' });
const since = id => db.prepare('SELECT recognizingSince FROM PurchaseDocument WHERE id=?').get(id).recognizingSince;

test('request timeout is 60 s', () => {
  assert.equal(pollinations.TIMEOUT_MS, 60_000);
});

test('a timeout is reported as such after the final attempt, with one log line per attempt', async () => {
  const log = captureInfo();
  let n = 0;
  global.fetch = async () => { n++; throw timeoutError(); };
  try {
    await assert.rejects(provider.recognize({ data: JPEG, mimeType: 'image/jpeg' }, { apiKey: 'k', model: 'm1', documentId: 7 }), e => e instanceof RecognitionError && e.message === 'Atpažinimo paslauga neatsakė per 60 s.');
  } finally { log.stop(); }
  assert.equal(n, 3);
  assert.equal(log.lines.length, 3);
  log.lines.forEach((l, i) => assert.match(l, new RegExp(`^\\[recognition\\] provider=POLLINATIONS model=m1 doc=7 attempt=${i + 1} ms=\\d+ outcome=timeout$`)));
});

test('another network error keeps the generic message and is logged as network error', async () => {
  const log = captureInfo();
  global.fetch = async () => { throw new TypeError('fetch failed'); };
  try {
    await assert.rejects(provider.recognize({ data: JPEG, mimeType: 'image/jpeg' }, { apiKey: 'secret-key-1', model: 'm1' }), e => e.message === 'Nepavyko susisiekti su atpažinimo paslauga.');
  } finally { log.stop(); }
  assert.ok(log.lines.every(l => / doc=- /.test(l) && /outcome=network error$/.test(l)));
  assert.ok(!log.lines.join('\n').includes('secret-key-1'), 'no key in the log');
});

test('http status, ok and bad json outcomes are logged', async () => {
  const log = captureInfo();
  try {
    global.fetch = async () => ({ ok: false, status: 401, text: async () => 'no' });
    await assert.rejects(provider.recognize({ data: JPEG, mimeType: 'image/jpeg' }, { apiKey: 'k', model: 'm2', documentId: 1 }));
    global.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); }, text: async () => '' });
    await assert.rejects(provider.recognize({ data: JPEG, mimeType: 'image/jpeg' }, { apiKey: 'k', model: 'm2', documentId: 1 }));
    global.fetch = async () => okReply;
    await provider.recognize({ data: JPEG, mimeType: 'image/jpeg' }, { apiKey: 'k', model: 'm2', documentId: 1 });
  } finally { log.stop(); }
  assert.deepEqual(log.lines.map(l => /outcome=(.+)$/.exec(l)[1]), ['http 401', 'bad json', 'ok']);
});

test('a schema retry is logged', async () => {
  const log = captureInfo();
  const bad = { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"docKind":"INVOICE"}' }, finish_reason: 'stop' }] }), text: async () => '' };
  let n = 0;
  global.fetch = async () => (n++ === 0 ? bad : okReply);
  try { await provider.recognize({ data: JPEG, mimeType: 'image/jpeg' }, { apiKey: 'k', model: 'm3' }); } finally { log.stop(); }
  assert.deepEqual(log.lines.map(l => /outcome=(.+)$/.exec(l)[1]), ['ok', 'schema retry', 'ok']);
});

test('the timeout message has ru/en translations', () => {
  const text = 'Atpažinimo paslauga neatsakė per 60 s.';
  const hit = RECOGNITION_PATTERNS.find(p => p.re.test(text));
  assert.ok(hit);
  const m = hit.re.exec(text);
  assert.match(hit.ru(...m), /60 с\./);
  assert.match(hit.en(...m), /within 60 s\./);
});

test('recognizingSince is set during the run, cleared after it and the total is logged', async () => {
  const d = row();
  let during = null, opts = null;
  const log = captureInfo();
  const slow = { async recognize(file, o) { during = since(d.id); opts = o; return extracted(); } };
  try { await rec.recognizeDocument(1, d.id, slow); } finally { log.stop(); }
  assert.ok(during && !Number.isNaN(Date.parse(during)));
  assert.equal(opts.documentId, d.id);
  assert.equal(since(d.id), null);
  assert.ok(log.lines.some(l => new RegExp(`^\\[recognition\\] doc=${d.id} total_ms=\\d+ status=EXTRACTED$`).test(l)));
});

test('recognizingSince is cleared when recognition fails', async () => {
  const d = row();
  const log = captureInfo();
  try { await rec.recognizeDocument(1, d.id, { async recognize() { throw new RecognitionError('API', 'x'); } }); } finally { log.stop(); }
  assert.equal(since(d.id), null);
  assert.equal(db.prepare('SELECT status FROM PurchaseDocument WHERE id=?').get(d.id).status, 'FAILED');
  assert.ok(log.lines.some(l => /status=FAILED$/.test(l)));
  const crash = row();
  const origError = console.error; console.error = () => {};
  try { await rec.recognizeDocument(1, crash.id, { async recognize() { throw new Error('boom'); } }); } finally { console.error = origError; }
  assert.equal(since(crash.id), null);
});

test('a second run while one is in progress is refused with 409; the first still finishes', async () => {
  const d = row();
  let release;
  const gate = new Promise(r => { release = r; });
  const first = rec.recognizeDocument(1, d.id, { async recognize() { await gate; return extracted(); } });
  await assert.rejects(rec.recognizeDocument(1, d.id, { async recognize() { throw new Error('must not run'); } }), e => e.status === 409 && e.message === 'Dokumentas jau atpažįstamas');
  assert.ok(since(d.id), 'the lock stays after the refused attempt');
  assert.equal(rec.publicRow(rec.getDocument(1, d.id)).recognizing, true);
  release();
  assert.equal((await first).status, 'EXTRACTED');
  assert.equal(since(d.id), null);
  assert.equal(rec.publicRow(rec.getDocument(1, d.id)).recognizing, false);
});

test('a lock older than 10 minutes is stale and ignored', async () => {
  const d = row();
  const old = new Date(Date.now() - 10 * 60 * 1000 - 5000).toISOString();
  db.prepare('UPDATE PurchaseDocument SET recognizingSince=? WHERE id=?').run(old, d.id);
  assert.equal(rec.publicRow(rec.getDocument(1, d.id)).recognizing, false);
  assert.equal((await rec.recognizeDocument(1, d.id, { async recognize() { return extracted(); } })).status, 'EXTRACTED');
  const fresh = row();
  db.prepare('UPDATE PurchaseDocument SET recognizingSince=? WHERE id=?').run(new Date(Date.now() - 60_000).toISOString(), fresh.id);
  assert.equal(rec.listDocuments(1).find(x => x.id === fresh.id).recognizing, true);
  await assert.rejects(rec.recognizeDocument(1, fresh.id, { async recognize() { return extracted(); } }), e => e.status === 409);
});

test('migration adds recognizingSince additively and idempotently', () => {
  const cols = () => db.prepare('PRAGMA table_info(PurchaseDocument)').all().map(c => c.name);
  assert.ok(cols().includes('recognizingSince'));
  const before = db.prepare('SELECT COUNT(*) AS n FROM PurchaseDocument').get().n;
  migratePurchaseDocuments(db); // second run: nothing happens
  db.prepare("DELETE FROM AppMigration WHERE version='2026-12-purchase-documents-v12'").run();
  db.exec('ALTER TABLE PurchaseDocument DROP COLUMN recognizingSince');
  assert.ok(!cols().includes('recognizingSince'));
  migratePurchaseDocuments(db);
  migratePurchaseDocuments(db);
  assert.ok(cols().includes('recognizingSince'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM PurchaseDocument').get().n, before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM AppMigration WHERE version='2026-12-purchase-documents-v12'").get().n, 1);
});
