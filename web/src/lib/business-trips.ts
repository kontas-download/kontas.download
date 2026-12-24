import type Database from 'better-sqlite3';
import { HttpError } from './errors';
import { personAccountFor, personAccounts } from './person-fund';
import { rules } from './rules';

// Business trips (komandiruotės), per diems (dienpinigiai) and the advance report (avansinė apyskaita).
// - Per diems: the daily rate is entered by the user (the company's amount, not above the maximum of Government resolution No. 526);
//   the program keeps no table of country rates. Days = calendar days of the trip; a first or last day shorter than 4 hours counts
//   at the share payroll.trip.shortDayShare, a one-day trip in Lithuania at payroll.trip.domesticOneDay (0 from 2026-10-01) of the
//   rules registry. The amount can be entered by hand.
// - Advance report: advances (bank payments to the person linked to the trip, minus what they returned), the purchases the person
//   paid themselves and the per diems. Advances − expenses − per diems > 0: the person returns the rest; < 0: the company owes it.
// - Posting: the per diems D <expense account> / K <person account (2445x, 448x, 449x)> on the report date, sourceType 'TRIP',
//   docNumber KOMANDIRUOTE-<id>. The purchases and bank payments post themselves through their own documents.
export const TRIP_SOURCE = 'TRIP';
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const DAY = 86_400_000;
const parse = (d: string) => Date.parse(d + 'T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const words = (v: string | null | undefined) => (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
export const tripDoc = (id: number) => `KOMANDIRUOTE-${id}`;

export function validDate(d: unknown): d is string {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(parse(d)) && iso(parse(d)) === d;
}
const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || null;
function amount(v: unknown, message: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new HttpError(400, message);
  return r2(n);
}

/** Throws HttpError 400 on wrong input (the preview endpoint passes user input). */
export function perDiemPreview(input: Record<string, unknown>) {
  const { dateFrom, dateTo } = input;
  if (!validDate(dateFrom) || !validDate(dateTo) || dateTo < dateFrom) throw new HttpError(400, 'Neteisinga data');
  const country = typeof input.country === 'string' ? input.country.trim().toUpperCase() : '';
  return perDiemProposal({ country, dateFrom, dateTo, dailyRate: amount(input.dailyRate, 'Neteisingas dienpinigių dydis') ?? 0, shortDays: Number(input.shortDays) || 0 });
}

export function perDiemProposal(input: { country: string; dateFrom: string; dateTo: string; dailyRate: number; shortDays: number }) {
  const days = Math.round((parse(input.dateTo) - parse(input.dateFrom)) / DAY) + 1;
  const shortDays = Math.min(Math.max(0, Math.trunc(input.shortDays)), Math.min(2, days));
  const shortShare = rules.number('payroll.trip.shortDayShare', input.dateFrom) / 100;
  const oneDayShare = input.country === 'LT' && days === 1 ? rules.number('payroll.trip.domesticOneDay', input.dateFrom) / 100 : 1;
  const perDiem = r2((input.dailyRate * (days - shortDays) + input.dailyRate * shortShare * shortDays) * oneDayShare);
  return { days, shortDays, perDiem, domesticOneDay: oneDayShare === 0, shortShare: shortShare * 100 };
}

interface TripRow { id: number; companyId: number; employeeId: number | null; personName: string; personAccount: string | null; country: string; destination: string | null; purpose: string | null; orderNo: string | null; dateFrom: string; dateTo: string; dailyRate: number; shortDays: number; perDiem: number; perDiemManual: number; expenseAccount: string | null; reportDate: string | null; note: string | null }

function trip(db: Database.Database, companyId: number, id: unknown): TripRow {
  const t = Number.isSafeInteger(Number(id)) ? db.prepare('SELECT * FROM BusinessTrip WHERE id=? AND companyId=?').get(Number(id), companyId) as TripRow | undefined : undefined;
  if (!t) throw new HttpError(404, 'Komandiruotė nerasta');
  return t;
}
const postedEntry = (db: Database.Database, companyId: number, id: number) =>
  db.prepare(`SELECT id, date, debitAccount, creditAccount, amount FROM GeneralEntry WHERE companyId=? AND sourceType='${TRIP_SOURCE}' AND docNumber=?`).get(companyId, tripDoc(id)) as { id: number; date: string; debitAccount: string; creditAccount: string; amount: number } | undefined;
const lockedThrough = (db: Database.Database, companyId: number) => (db.prepare('SELECT lockedThrough FROM AccountingLock WHERE companyId=?').get(companyId) as { lockedThrough: string | null } | undefined)?.lockedThrough ?? null;

/** Employees, the person accounts and the expense accounts to choose from; the default expense account is a "komandir…" one. */
export function tripChoices(db: Database.Database, companyId: number) {
  const employees = db.prepare('SELECT id, name, active FROM Employee WHERE companyId=? ORDER BY active DESC, name').all(companyId);
  const expenseAccounts = db.prepare("SELECT code, name FROM ChartOfAccount WHERE code GLOB '6*' ORDER BY code").all() as { code: string; name: string }[];
  return { employees, personAccounts: personAccounts(db), expenseAccounts, defaultExpenseAccount: expenseAccounts.find(a => /komandir/i.test(a.name))?.code ?? null };
}

export function listTrips(db: Database.Database, companyId: number, year: number) {
  return (db.prepare(`SELECT t.id, t.personName, t.country, t.destination, t.orderNo, t.dateFrom, t.dateTo, t.perDiem, t.reportDate,
      EXISTS(SELECT 1 FROM GeneralEntry g WHERE g.companyId=t.companyId AND g.sourceType='${TRIP_SOURCE}' AND g.docNumber='KOMANDIRUOTE-'||t.id) posted
    FROM BusinessTrip t WHERE t.companyId=? AND (substr(t.dateFrom,1,4)=? OR substr(t.dateTo,1,4)=?) ORDER BY t.dateFrom DESC, t.id DESC`).all(companyId, String(year), String(year)) as { posted: number }[])
    .map(t => ({ ...t, posted: t.posted === 1 }));
}

/** Creates (no id) or changes a trip. A trip whose advance report is posted cannot change: the report is undone first. */
export function saveTrip(db: Database.Database, companyId: number, input: Record<string, unknown>) {
  const existing = input.id === undefined || input.id === null || input.id === '' ? null : trip(db, companyId, input.id);
  if (existing && postedEntry(db, companyId, existing.id)) throw new HttpError(409, 'Avansinė apyskaita įregistruota: pirmiausia ją atšaukite');
  const { dateFrom, dateTo } = input;
  if (!validDate(dateFrom) || !validDate(dateTo)) throw new HttpError(400, 'Neteisinga data');
  if (dateTo < dateFrom) throw new HttpError(400, 'Komandiruotės pabaiga ankstesnė už pradžią');
  if (parse(dateTo) - parse(dateFrom) > 366 * DAY) throw new HttpError(400, 'Komandiruotė ilgesnė nei metai');
  let employeeId: number | null = null;
  let personName = text(input.personName, 120);
  if (input.employeeId !== undefined && input.employeeId !== null && input.employeeId !== '') {
    const e = db.prepare('SELECT id, name FROM Employee WHERE id=? AND companyId=?').get(Number(input.employeeId), companyId) as { id: number; name: string } | undefined;
    if (!e) throw new HttpError(404, 'Darbuotojas nerastas');
    employeeId = e.id;
    personName = e.name;
  }
  if (!personName) throw new HttpError(400, 'Nurodykite komandiruojamą asmenį');
  const country = typeof input.country === 'string' && /^[A-Za-z]{2}$/.test(input.country.trim()) ? input.country.trim().toUpperCase() : null;
  if (!country) throw new HttpError(400, 'Nurodykite šalies kodą (2 raidės, pvz. LT, DE)');
  const dailyRate = amount(input.dailyRate, 'Neteisingas dienpinigių dydis') ?? 0;
  const shortDays = Number(input.shortDays ?? 0);
  if (![0, 1, 2].includes(shortDays)) throw new HttpError(400, 'Trumpesnių nei 4 val. dienų gali būti 0, 1 arba 2');
  const proposal = perDiemProposal({ country, dateFrom, dateTo, dailyRate, shortDays });
  const manual = amount(input.perDiem, 'Neteisinga dienpinigių suma');
  let personAccount: string | null = text(input.personAccount, 20);
  if (personAccount && !personAccounts(db).some(a => a.code === personAccount)) throw new HttpError(400, 'Pasirinkite asmens sąskaitą iš sąskaitų plano (2445..., 448... arba 449...)');
  personAccount ??= personAccountFor(db, companyId, personName);
  const row = { companyId, employeeId, personName, personAccount, country, destination: text(input.destination), purpose: text(input.purpose, 500), orderNo: text(input.orderNo, 60),
    dateFrom, dateTo, dailyRate, shortDays: proposal.shortDays, perDiem: manual ?? proposal.perDiem, perDiemManual: manual === null ? 0 : 1, note: text(input.note, 500) };
  if (existing) {
    db.prepare(`UPDATE BusinessTrip SET employeeId=@employeeId, personName=@personName, personAccount=@personAccount, country=@country, destination=@destination, purpose=@purpose, orderNo=@orderNo,
      dateFrom=@dateFrom, dateTo=@dateTo, dailyRate=@dailyRate, shortDays=@shortDays, perDiem=@perDiem, perDiemManual=@perDiemManual, note=@note WHERE id=@id AND companyId=@companyId`).run({ ...row, id: existing.id });
    return existing.id;
  }
  return Number(db.prepare(`INSERT INTO BusinessTrip(companyId, employeeId, personName, personAccount, country, destination, purpose, orderNo, dateFrom, dateTo, dailyRate, shortDays, perDiem, perDiemManual, note)
    VALUES(@companyId, @employeeId, @personName, @personAccount, @country, @destination, @purpose, @orderNo, @dateFrom, @dateTo, @dailyRate, @shortDays, @perDiem, @perDiemManual, @note)`).run(row).lastInsertRowid);
}

export function deleteTrip(db: Database.Database, companyId: number, id: unknown) {
  const t = trip(db, companyId, id);
  if (postedEntry(db, companyId, t.id)) throw new HttpError(409, 'Avansinė apyskaita įregistruota: pirmiausia ją atšaukite');
  db.prepare('DELETE FROM BusinessTrip WHERE id=? AND companyId=?').run(t.id, companyId);
}

interface PurchaseLine { id: number; doc: string; date: string; clientName: string | null; sumWithVat: number; paidBy: string | null; paidByName: string | null; personAccount: string | null }
interface BankLine { id: number; date: string; clientName: string | null; sum: number; notes: string | null; counterAccount: string | null }
const PURCHASE_COLS = "p.id, TRIM(COALESCE(p.series,'')||' '||COALESCE(p.number,'')) doc, substr(p.purchaseDate,1,10) date, p.clientName, ROUND(p.sumWithVat,2) sumWithVat, p.paidBy, p.paidByName, p.personAccount";
const BANK_COLS = 'b.id, substr(b.date,1,10) date, b.clientName, ROUND(b.sum,2) sum, b.notes, b.counterAccount';

/** The trip with its per diems, the linked documents, the advance report totals and the documents that may belong to it. */
export function tripReport(db: Database.Database, companyId: number, id: unknown) {
  const t = trip(db, companyId, id);
  const purchases = db.prepare(`SELECT ${PURCHASE_COLS} FROM BusinessTripLink l JOIN Purchase p ON p.id=l.sourceId AND p.companyId=l.companyId WHERE l.tripId=? AND l.sourceType='PURCHASE' ORDER BY p.purchaseDate, p.id`).all(t.id) as PurchaseLine[];
  const bank = db.prepare(`SELECT ${BANK_COLS} FROM BusinessTripLink l JOIN BankTransaction b ON b.id=l.sourceId AND b.companyId=l.companyId WHERE l.tripId=? AND l.sourceType='BANK' ORDER BY b.date, b.id`).all(t.id) as BankLine[];
  // Only what the person paid from own money is settled in the report; purchases the company paid are shown as other trip costs.
  const own = (p: PurchaseLine) => p.paidBy === 'PERSON';
  const advances = r2(bank.reduce((a, b) => a - b.sum, 0));
  const expenses = r2(purchases.filter(own).reduce((a, p) => a + p.sumWithVat, 0));
  const companyPaid = r2(purchases.filter(p => !own(p)).reduce((a, p) => a + p.sumWithVat, 0));
  const balance = r2(advances - expenses - t.perDiem);
  const warnings: string[] = [];
  if (!t.personAccount) warnings.push('noPersonAccount');
  if (t.personAccount && purchases.some(p => own(p) && p.personAccount !== t.personAccount)) warnings.push('purchaseAccount');
  if (t.personAccount && bank.some(b => (b.counterAccount || '') !== t.personAccount)) warnings.push('bankAccount');
  const name = words(t.personName);
  const from = iso(parse(t.dateFrom) - 30 * DAY), to = iso(parse(t.dateTo) + 30 * DAY);
  const candidatePurchases = (db.prepare(`SELECT ${PURCHASE_COLS} FROM Purchase p WHERE p.companyId=? AND p.paidBy='PERSON' AND date(p.purchaseDate) BETWEEN ? AND ?
      AND NOT EXISTS(SELECT 1 FROM BusinessTripLink l WHERE l.companyId=p.companyId AND l.sourceType='PURCHASE' AND l.sourceId=p.id) ORDER BY p.purchaseDate, p.id`).all(companyId, from, to) as PurchaseLine[])
    .filter(p => (t.personAccount && p.personAccount === t.personAccount) || (name.length > 0 && name.every(w => words(p.paidByName).includes(w))));
  const candidateBank = (db.prepare(`SELECT ${BANK_COLS} FROM BankTransaction b WHERE b.companyId=? AND date(b.date) BETWEEN ? AND ?
      AND NOT EXISTS(SELECT 1 FROM BusinessTripLink l WHERE l.companyId=b.companyId AND l.sourceType='BANK' AND l.sourceId=b.id) ORDER BY b.date, b.id`).all(companyId, from, to) as BankLine[])
    .filter(b => (t.personAccount && b.counterAccount === t.personAccount) || (name.length > 0 && name.every(w => words(b.clientName).includes(w))));
  const entry = postedEntry(db, companyId, t.id) ?? null;
  const lock = lockedThrough(db, companyId);
  return {
    trip: { ...t, perDiemManual: t.perDiemManual === 1 }, proposal: perDiemProposal(t),
    purchases, bank, advances, expenses, companyPaid, perDiem: t.perDiem, balance, warnings,
    candidates: { purchases: candidatePurchases, bank: candidateBank },
    posted: entry, lockedThrough: lock, locked: Boolean(lock && entry && lock >= entry.date),
  };
}

/** Links (or unlinks) a purchase the person paid or a bank payment to the person; a document belongs to one trip. */
export function linkTripDocument(db: Database.Database, companyId: number, input: { tripId?: unknown; sourceType?: unknown; sourceId?: unknown; linked?: unknown }) {
  const t = trip(db, companyId, input.tripId);
  if (postedEntry(db, companyId, t.id)) throw new HttpError(409, 'Avansinė apyskaita įregistruota: pirmiausia ją atšaukite');
  const type = input.sourceType === 'PURCHASE' || input.sourceType === 'BANK' ? input.sourceType : null;
  const sourceId = Number(input.sourceId);
  if (!type || !Number.isSafeInteger(sourceId)) throw new HttpError(400, 'Neteisingi duomenys');
  if (input.linked === false) {
    db.prepare('DELETE FROM BusinessTripLink WHERE companyId=? AND tripId=? AND sourceType=? AND sourceId=?').run(companyId, t.id, type, sourceId);
    return tripReport(db, companyId, t.id);
  }
  const exists = db.prepare(`SELECT 1 FROM ${type === 'PURCHASE' ? 'Purchase' : 'BankTransaction'} WHERE id=? AND companyId=?`).get(sourceId, companyId);
  if (!exists) throw new HttpError(404, 'Dokumentas nerastas');
  const other = db.prepare('SELECT tripId FROM BusinessTripLink WHERE companyId=? AND sourceType=? AND sourceId=?').get(companyId, type, sourceId) as { tripId: number } | undefined;
  if (other && other.tripId !== t.id) throw new HttpError(409, 'Dokumentas jau priskirtas kitai komandiruotei');
  db.prepare('INSERT OR IGNORE INTO BusinessTripLink(companyId, tripId, sourceType, sourceId) VALUES(?,?,?,?)').run(companyId, t.id, type, sourceId);
  return tripReport(db, companyId, t.id);
}

/** Posts the advance report: the per diems D expense account / K person account on the report date. */
export function postTripReport(db: Database.Database, companyId: number, input: { id?: unknown; reportDate?: unknown; expenseAccount?: unknown; personAccount?: unknown }) {
  db.transaction(() => {
    const t = trip(db, companyId, input.id);
    if (postedEntry(db, companyId, t.id)) throw new HttpError(409, 'Avansinė apyskaita jau įregistruota');
    const date = input.reportDate;
    if (!validDate(date)) throw new HttpError(400, 'Neteisinga data');
    if (date < t.dateFrom) throw new HttpError(400, 'Avansinės apyskaitos data ankstesnė už komandiruotės pradžią');
    const lock = lockedThrough(db, companyId);
    if (lock && lock >= date) throw new HttpError(409, 'Laikotarpis užrakintas: avansinės apyskaitos registruoti negalima');
    const expense = typeof input.expenseAccount === 'string' ? input.expenseAccount.trim() : '';
    if (!expense.startsWith('6') || !db.prepare('SELECT 1 FROM ChartOfAccount WHERE code=?').get(expense)) throw new HttpError(400, 'Pasirinkite dienpinigių sąnaudų sąskaitą (6...) iš sąskaitų plano');
    const person = typeof input.personAccount === 'string' && input.personAccount.trim() ? input.personAccount.trim() : t.personAccount;
    if (!person || !personAccounts(db).some(a => a.code === person)) throw new HttpError(400, 'Pasirinkite asmens sąskaitą iš sąskaitų plano (2445..., 448... arba 449...)');
    if (Math.round(t.perDiem * 100) <= 0) throw new HttpError(409, 'Dienpinigių nėra: registruoti nėra ko');
    const clientId = t.employeeId ? (db.prepare('SELECT clientId FROM Employee WHERE id=?').get(t.employeeId) as { clientId: number | null } | undefined)?.clientId ?? null : null;
    db.prepare('UPDATE BusinessTrip SET reportDate=?, expenseAccount=?, personAccount=? WHERE id=? AND companyId=?').run(date, expense, person, t.id, companyId);
    db.prepare(`INSERT INTO GeneralEntry(companyId,date,docNumber,debitAccount,creditAccount,amount,clientId,clientName,description,sourceType,sourceId,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,'${TRIP_SOURCE}',NULL,datetime('now'),datetime('now'))`)
      .run(companyId, date, tripDoc(t.id), expense, person, t.perDiem, clientId, t.personName,
        `Dienpinigiai: ${[t.destination, t.country].filter(Boolean).join(', ')} ${t.dateFrom}–${t.dateTo}${t.orderNo ? `, įsakymas ${t.orderNo}` : ''}`.slice(0, 250));
  }).immediate();
  return tripReport(db, companyId, input.id);
}

export function cancelTripReport(db: Database.Database, companyId: number, id: unknown) {
  const t = trip(db, companyId, id);
  const entry = postedEntry(db, companyId, t.id);
  if (!entry) throw new HttpError(404, 'Avansinė apyskaita neįregistruota');
  const lock = lockedThrough(db, companyId);
  if (lock && lock >= entry.date) throw new HttpError(409, 'Laikotarpis užrakintas: avansinės apyskaitos atšaukti negalima');
  db.transaction(() => {
    db.prepare(`DELETE FROM GeneralEntry WHERE companyId=? AND sourceType='${TRIP_SOURCE}' AND docNumber=?`).run(companyId, tripDoc(t.id));
    db.prepare('UPDATE BusinessTrip SET reportDate=NULL WHERE id=? AND companyId=?').run(t.id, companyId);
  })();
  return tripReport(db, companyId, t.id);
}
