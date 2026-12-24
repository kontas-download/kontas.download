const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Database = require('better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-settings-'));
process.env.DATABASE_URL = 'file:' + path.join(temp, 'test.db');
const fixture = new Database(process.env.DATABASE_URL.slice(5));
fixture.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
for (const id of [1, 2]) fixture.prepare("INSERT INTO Company (id, name, currencyCode, isDefault, createdAt, updatedAt) VALUES (?, ?, 'EUR', 0, datetime('now'), datetime('now'))").run(id, 'Company ' + id);
fixture.close();
const realLoad = Module._load;
Module._load = function (name, parent, isMain) {
  if (name === 'next/headers') return { cookies: async () => ({ get: () => undefined }) };
  if (name.startsWith('@/')) name = path.join(__dirname, '../src', name.slice(2));
  return realLoad.call(this, name, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { getDb } = require('../src/lib/db.ts');
const { namespaces } = require('../src/lib/i18n/messages/index.ts');
const menu = require('../src/lib/menu.ts');
const { listConnections, firstSteps, accountingOverview } = require('../src/lib/settings-status.ts');
const { stepsHidden, hideSteps } = require('../src/lib/first-steps.ts');
const { loadSettings } = require('../src/lib/tax-calendar.ts');

const db = getDb();
after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
const src = path.join(__dirname, '../src');
const state = (company = 1, now) => Object.fromEntries(listConnections(db, company, now).map(c => [c.key, c.state]));
const text = (lang, key) => { const i = key.indexOf('.'); return namespaces[key.slice(0, i)][lang][key.slice(i + 1)]; };

test('every page is reachable from the menu, a settings section or the payroll tabs, once', () => {
  const pages = fs.readdirSync(path.join(src, 'app'), { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(src, 'app', e.name, 'page.tsx'))).map(e => '/' + e.name).filter(p => p !== '/login');
  const items = [...menu.TOP_ITEMS, menu.BUREAU_ITEM, ...menu.MENU_GROUPS.flatMap(g => g.items), ...menu.BOTTOM_ITEMS].map(i => i.href);
  assert.equal(new Set(items).size, items.length, 'no entry is shown twice');
  const reachable = new Set([...items, ...menu.SETTINGS_SECTIONS.map(s => s.href), ...menu.PAYROLL_TABS.map(p => p.href)]);
  assert.deepEqual(pages.filter(p => !reachable.has(p)), []);
  for (const href of reachable) if (href !== '/') assert.ok(fs.existsSync(path.join(src, 'app', href, 'page.tsx')), href);
});

test('menu entries, groups, sections, tabs and states have texts in every language', () => {
  const keys = [...[...menu.TOP_ITEMS, menu.BUREAU_ITEM, ...menu.MENU_GROUPS.flatMap(g => g.items), ...menu.BOTTOM_ITEMS].map(i => i.name), ...menu.MENU_GROUPS.map(g => 'nav.group_' + g.key), 'nav.group_addons',
    ...menu.SETTINGS_SECTIONS.flatMap(s => ['settings.sec_' + s.key, 'settings.scope_' + s.scope]), ...menu.PAYROLL_TABS.flatMap(p => ['nav.' + p.key, 'nav.' + p.key + 'Hint']),
    ...listConnections(db, 1).map(c => 'settings.conn_' + c.key), ...['WORKING', 'ON', 'INCOMPLETE', 'ERROR', 'OFF'].map(s => 'settings.state_' + s),
    ...firstSteps(db, 1).flatMap(s => ['dashboard.step_' + s.key, 'dashboard.step_' + s.key + 'Hint', ...s.missing.map(m => 'dashboard.miss_' + m)]), 'dashboard.miss_vatCode',
    ...['VAT', 'NO_VAT', 'NO_VAT_CODE', 'ON', 'OFF'].map(r => 'tax.cal.reason_' + r), ...['STANDARD_VAT', 'NON_VAT', 'SVS_LT'].map(m => 'settings.acc_vat_' + m)];
  for (const lang of ['lt', 'ru', 'en']) for (const key of keys) assert.ok(text(lang, key), `${lang}: ${key}`);
});

test('settings and payroll pages keep their menu entry, and /settings is not the parent of the other sections', () => {
  assert.equal(menu.settingsSectionOf('/settings').key, 'mine');
  assert.equal(menu.settingsSectionOf('/settings/api').key, 'connections');
  assert.equal(menu.settingsSectionOf('/companies').key, 'company');
  assert.equal(menu.settingsSectionOf('/invoices'), undefined);
  for (const p of ['/settings', '/settings/mail', '/companies', '/automation', '/users']) assert.equal(menu.menuHrefOf(p), '/settings');
  assert.equal(menu.menuHrefOf('/payrolls/references'), '/payroll');
  assert.equal(menu.menuGroupOf('/payrolls'), 'staff');
  assert.equal(menu.menuGroupOf('/purchase-documents/12'), 'purchases');
  assert.equal(menu.menuGroupOf('/'), null);
});

test('connection states follow the stored settings of that company only', () => {
  assert.deepEqual(new Set(Object.values(state())), new Set(['OFF']));
  db.prepare("INSERT INTO CompanyMailSettings VALUES(1,'smtp.example.test',587,0,'a@example.test','','',0)").run();
  assert.equal(state().mail, 'INCOMPLETE');
  db.prepare('UPDATE CompanyMailSettings SET enabled=1').run();
  assert.equal(state().mail, 'ON', 'nothing has confirmed the sending, so it is not reported as working');

  db.prepare("INSERT INTO CompanyDocumentInbox(companyId,enabled,host) VALUES(1,1,'imap.example.test')").run();
  assert.equal(state().inbox, 'ON');
  db.prepare("UPDATE CompanyDocumentInbox SET lastRunAt='2026-12-01T00:00:00Z'").run();
  assert.equal(state().inbox, 'WORKING');
  db.prepare("UPDATE CompanyDocumentInbox SET lastError='x'").run();
  assert.deepEqual(listConnections(db, 1).find(c => c.key === 'inbox'), { key: 'inbox', state: 'ERROR', error: 'x', href: '/settings/mail#inbox' });

  db.prepare("INSERT INTO CompanyApiCredential(companyId,provider,username,secretEncrypted,environment,status) VALUES(1,'VMI_EDS','u','s','TEST','CONFIGURED')").run();
  assert.equal(state().VMI_EDS, 'INCOMPLETE', 'entered, but sending is off');
  db.prepare("UPDATE CompanyApiCredential SET environment='PRODUCTION'").run();
  assert.equal(state().VMI_EDS, 'ON');
  db.prepare("UPDATE CompanyApiCredential SET status='CONNECTED'").run();
  assert.equal(state().VMI_EDS, 'WORKING');

  // The recognition key counts only for the chosen provider.
  db.prepare("INSERT INTO CompanyRecognitionSettings(companyId,enabled,apiKeyEncrypted,provider) VALUES(1,1,'k','POLLINATIONS')").run();
  assert.equal(state().recognition, 'OFF');
  db.prepare("UPDATE CompanyRecognitionSettings SET provider='PRIMARY'").run();
  assert.equal(state().recognition, 'ON');
  assert.deepEqual(new Set(Object.values(state(2))), new Set(['OFF']), 'another company is not affected');
});

test('an expired bank permission or certificate is an error even without a stored message', () => {
  db.prepare("INSERT INTO BankApiSettings(companyId,applicationId,enabled) VALUES(1,'a',1)").run();
  assert.equal(state().bank, 'INCOMPLETE', 'no account chosen yet');
  const session = db.prepare("INSERT INTO BankApiSession(companyId,sessionId,aspspName,aspspCountry,validUntil) VALUES(1,'s','Bank','LT','2027-01-01T00:00:00Z')").run().lastInsertRowid;
  db.prepare("INSERT INTO BankApiAccount(companyId,sessionRowId,uid,enabled,lastSyncedAt) VALUES(1,?,'u',1,'2026-12-01')").run(session);
  assert.equal(state(1, Date.parse('2026-12-20')).bank, 'WORKING');
  assert.equal(state(1, Date.parse('2027-02-01')).bank, 'ERROR');
  db.prepare("INSERT INTO ImasCertificate(companyId,certificate,validTo,environment,lastCheckedAt) VALUES(1,'c','2027-01-01T00:00:00Z','PRODUCTION','2026-12-01')").run();
  assert.equal(state(1, Date.parse('2026-12-20')).imas, 'WORKING');
  assert.equal(state(1, Date.parse('2027-02-01')).imas, 'ERROR');
});

test('first steps name what is missing and are done one by one', () => {
  const steps = () => Object.fromEntries(firstSteps(db, 2).map(s => [s.key, s.done]));
  assert.deepEqual(steps(), { requisites: false, mail: false, bank: false, reports: false });
  assert.deepEqual(firstSteps(db, 2)[0].missing, ['code', 'address', 'bankIban']);
  db.prepare("UPDATE Company SET code='300000002', address='Vilnius', bankIban='LT00', isVatPayer=1 WHERE id=2").run();
  assert.deepEqual(firstSteps(db, 2)[0].missing, ['vatCode'], 'a VAT payer needs the VAT code');
  db.prepare("UPDATE Company SET vatCode='LT100000000000' WHERE id=2").run();
  db.prepare("INSERT INTO CompanyMailSettings VALUES(2,'smtp.example.test',587,0,'a@example.test','','',1)").run();
  db.prepare("INSERT INTO BankTransaction(companyId,date,sum) VALUES(2,'2026-12-01',1)").run();
  db.prepare("INSERT INTO CompanyObligation(companyId,code,enabled) VALUES(2,'GPM313',1)").run();
  assert.deepEqual(steps(), { requisites: true, mail: true, bank: true, reports: true });
});

test('the first-steps list can be put away per company', () => {
  const cookie = hideSteps(hideSteps(undefined, 2), 13);
  assert.equal(cookie, '2.13');
  assert.equal(hideSteps(cookie, 2), '2.13');
  assert.ok(stepsHidden(cookie, 13) && !stepsHidden(cookie, 1) && !stepsHidden(undefined, 1));
  assert.equal(hideSteps('x; <b>', 3), '3', 'a damaged cookie is cleaned');
});

test('the accounting section shows defaults and then the stored values', () => {
  assert.deepEqual(accountingOverview(db, 1, 'NON_VAT'), { lockedThrough: null, costMethod: 'OFF', depreciation: 'STRAIGHT_LINE', approvalSteps: 0, supplierRules: 0, bankRules: 0, obligations: 0, taxMode: 'NON_VAT' });
  db.prepare("INSERT INTO InventorySettings(companyId,method) VALUES(1,'FIFO')").run();
  db.prepare("INSERT INTO AccountingLock(companyId,lockedThrough) VALUES(1,'2025-12-31')").run();
  const o = accountingOverview(db, 1, 'STANDARD_VAT');
  assert.equal(o.costMethod, 'FIFO');
  assert.equal(o.lockedThrough, '2025-12-31');
});

test('the tax calendar gives reasons as codes, so that they are shown in the language of the user', () => {
  for (const s of loadSettings(db, 1, '2026-12-24')) assert.match(s.reason, /^(VAT|NO_VAT|NO_VAT_CODE|ON|OFF)$/, s.code);
});

test('interface texts are free of technical words and of old names of the settings', () => {
  const banned = /Multi-Company|\(CRM|\(Payroll\)|Chart of Accounts\)|(Nustatymai|Настройки|Settings) → API|API-доступ|API prieig|API access|→ SMTP|SQLite/;
  for (const [ns, dict] of Object.entries(namespaces)) for (const lang of ['lt', 'ru', 'en']) for (const [key, value] of Object.entries(dict[lang])) assert.doesNotMatch(String(value), banned, `${ns}.${key} (${lang})`);
  const { helpPages } = require('../src/lib/help/pages.ts');
  const all = JSON.stringify(helpPages);
  assert.doesNotMatch(all, /(Nustatymai|Настройки|Settings) → API|Įmonių valdymas|Управление компаниями|STANDARD_VAT|NON_VAT/);
  // Automatic sending exists since 0.5.1 (off by default): the help must not deny it.
  assert.doesNotMatch(all, /Nėra automatinio ar suplanuoto|Нет автоматической или плановой|No automatic or scheduled/);
});

test('every form field and icon button has a name a screen reader can say', () => {
  const FIELDS = new Set(['input', 'select', 'textarea']);
  const bad = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name)] : []);
  for (const file of walk(src)) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node, inLabel) => {
      const open = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      if (open) {
        const tag = open.tagName.getText(), attrs = open.attributes.properties, has = k => attrs.some(a => ts.isJsxAttribute(a) && a.name.getText() === k);
        const spread = attrs.some(ts.isJsxSpreadAttribute), at = `${path.relative(src, file)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
        const hidden = attrs.some(a => ts.isJsxAttribute(a) && a.name.getText() === 'type' && a.initializer?.getText() === '"hidden"');
        if (FIELDS.has(tag) && !inLabel && !spread && !hidden && !['id', 'aria-label', 'aria-labelledby'].some(has)) bad.push(`${at} <${tag}>`);
        if (tag === 'button' && ts.isJsxElement(node) && !spread && !has('aria-label') && !has('title')) {
          const kids = node.children.filter(c => !(ts.isJsxText(c) && !c.getText().trim()));
          if (kids.every(c => ts.isJsxSelfClosingElement(c))) bad.push(`${at} <button>`);
        }
        inLabel ||= tag === 'label';
      }
      ts.forEachChild(node, child => visit(child, inLabel));
    };
    visit(sf, false);
  }
  assert.deepEqual(bad, []);
});

test('every literal text key used in the code exists', () => {
  const missing = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
  for (const file of walk(src)) for (const m of fs.readFileSync(file, 'utf8').matchAll(/\b(?:t|tr|pageTitle)\(\s*'([a-zA-Z]+)\.([\w.]+)'\s*[,)]/g)) if (!(m[2] in (namespaces[m[1]]?.lt ?? {}))) missing.push(`${path.relative(src, file)}: ${m[1]}.${m[2]}`);
  assert.deepEqual(missing, []);
});
