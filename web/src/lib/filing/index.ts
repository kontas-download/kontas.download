import type Database from 'better-sqlite3';
import { getAccess, parseProvider, recordAccessCheck, type PublicCredential } from '../api-access';
import { HttpError, translateServerError, type ErrorLang } from '../errors';
import { samDraft, sodraEmployees } from '../sodra';
import { prepareObligation } from '../tax-prepare';
import { OBLIGATION_CODES, type ObligationCode } from '../tax-calendar';
import { FORM_PROVIDER, PROVIDERS } from './providers';
import { neverSent, soapPost, type SoapPost } from './soap';
import type { FilingDoc, FilingProvider, FilingResult } from './types';

export { FORM_PROVIDER, PROVIDERS } from './providers';
export type { FilingProvider, FilingProviderId, FilingResult, FilingResultCode } from './types';

// What is filed: a tax calendar entry by its period, or a 1-SD / 2-SD notice of one employee by the date work starts or ends.
export interface FilingEntry { code: string; periodEnd: string; employeeId?: number }
const NOTICES = ['1-SD', '2-SD'];

export function filingEntry(code: unknown, periodEnd: unknown, employeeId?: unknown): FilingEntry {
  const notice = NOTICES.includes(code as string);
  if (!notice && !OBLIGATION_CODES.includes(code as ObligationCode)) throw new HttpError(400, 'Nežinoma prievolė');
  if (typeof periodEnd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) || new Date(periodEnd + 'T00:00:00Z').toJSON()?.slice(0, 10) !== periodEnd) throw new HttpError(400, 'Neteisinga laikotarpio pabaigos data');
  if (!notice) return { code: code as string, periodEnd };
  const id = Number(employeeId);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Neteisingi duomenys');
  return { code: code as string, periodEnd, employeeId: id };
}

/** The code under which attempts are logged; notices of different employees on one date stay apart. */
const logCode = (e: FilingEntry) => e.employeeId ? `${e.code}#${e.employeeId}` : e.code;

export function providerForForm(formCode: string): FilingProvider | null {
  const id = FORM_PROVIDER[formCode];
  return id ? PROVIDERS[id] : null;
}

function target(formCode: string) {
  const provider = providerForForm(formCode);
  if (!provider) throw new HttpError(400, 'Šiai formai pateikimo sąsajos nėra');
  return provider;
}

export interface FilingAttempt { id: number; provider: string; formCode: string; periodEnd: string; at: string; actorId: number | null; action: 'SUBMIT' | 'CHECK'; result: string; message: string; ref: string | null }

export function listAttempts(db: Database.Database, companyId: number, entry: FilingEntry): FilingAttempt[] {
  return db.prepare('SELECT id,provider,formCode,periodEnd,at,actorId,action,result,message,ref FROM FilingAttempt WHERE companyId=? AND formCode=? AND periodEnd=? ORDER BY id DESC LIMIT 50').all(companyId, logCode(entry), entry.periodEnd) as FilingAttempt[];
}

// A stored message is the program's sentence and, after the mark, the words of the institution.
const ANSWER = ' Atsakymas: ';
const fullMessage = (r: FilingResult) => r.message + (r.detail ? ANSWER + r.detail : '');
export function localizeFiling(message: string, lang: ErrorLang): string {
  const at = message.indexOf(ANSWER), own = at < 0 ? message : message.slice(0, at);
  return translateServerError(own, lang) + (at < 0 ? '' : { lt: ANSWER, ru: ' Ответ: ', en: ' Answer: ' }[lang] + message.slice(at + ANSWER.length));
}

function failed(error: unknown, action: 'SUBMIT' | 'CHECK', ref: string | null): FilingResult {
  if (error instanceof HttpError) return { result: 'ERROR', message: error.message, ref };
  if (action === 'CHECK' || neverSent(error)) return { result: 'ERROR', message: 'Sistema neatsako: niekas neišsiųsta. Pabandykite vėliau.', ref };
  return { result: 'UNKNOWN', message: 'Neaišku, ar failas gautas: ryšys nutrūko. Prieš siųsdami dar kartą patikrinkite sistemoje.', ref };
}

/** The file of the entry, made anew from the books. A file with errors is never sent. */
function filingDoc(db: Database.Database, companyId: number, e: FilingEntry): FilingDoc {
  const company = db.prepare('SELECT code FROM Company WHERE id=?').get(companyId) as { code: string | null };
  let file: { name: string; content: string } | null | undefined;
  if (e.employeeId) {
    const person = sodraEmployees(db, companyId).find(x => x.id === e.employeeId);
    if ((e.code === '1-SD' ? person?.startDate : person?.endDate) !== e.periodEnd) throw new HttpError(409, 'Duomenys pasikeitė. Perkraukite puslapį.');
    file = (e.code === '1-SD' ? person!.start : person!.end)?.file;
  } else if (e.code === 'SAM') {
    file = samDraft(db, companyId, Number(e.periodEnd.slice(0, 4)), Number(e.periodEnd.slice(5, 7))).file;
  } else {
    const doc = prepareObligation(db, companyId, e.code as ObligationCode, e.periodEnd);
    // FR0600 comes with the i.SAF register; that one goes to i.MAS, not to EDS.
    file = doc.issues.some(i => i.level === 'error') ? null : doc.files.find(f => f.name.endsWith('.ffdata'));
  }
  if (!file) throw new HttpError(400, 'Failas neparuoštas: pirmiausia ištaisykite patikrinimų klaidas');
  return { name: file.name, content: file.content, description: `${e.code} ${e.periodEnd}`, personCode: (company.code ?? '').trim() };
}

export interface FilingDeps { post?: SoapPost; now?: () => number }
const OPEN = ['SENDING', 'SUBMITTED', 'ACCEPTED', 'UNKNOWN'];

/**
 * Sends the file. The attempt is written before the request, so a stop in the middle leaves a trace. A file that was sent already
 * (or may have been) is sent again only with `again`.
 */
export async function submitFiling(db: Database.Database, companyId: number, actorId: number | null, entry: FilingEntry, again = false, deps: FilingDeps = {}): Promise<FilingResult> {
  const provider = target(entry.code);
  const access = getAccess(db, companyId, provider.id);
  const doc = filingDoc(db, companyId, entry);
  const last = listAttempts(db, companyId, entry).find(a => a.action === 'SUBMIT');
  const now = deps.now?.() ?? Date.now();
  if (last?.result === 'SENDING' && now - Date.parse(last.at) < 90_000) throw new HttpError(409, 'Failas jau siunčiamas');
  if (!again && last && OPEN.includes(last.result)) throw new HttpError(409, 'Šis failas jau buvo siųstas. Norėdami siųsti dar kartą, patvirtinkite tai.');
  const id = db.prepare("INSERT INTO FilingAttempt(companyId,provider,formCode,periodEnd,actorId,action,result,message,ref) VALUES(?,?,?,?,?,'SUBMIT','SENDING','',NULL)").run(companyId, provider.id, logCode(entry), entry.periodEnd, actorId).lastInsertRowid;
  const result = await provider.submit(access, doc, deps.post ?? soapPost).catch(e => failed(e, 'SUBMIT', null));
  db.prepare('UPDATE FilingAttempt SET result=?,message=?,ref=? WHERE id=?').run(result.result, fullMessage(result), result.ref, id);
  return result;
}

/** Asks what became of the last file sent for the entry. */
export async function checkFiling(db: Database.Database, companyId: number, actorId: number | null, entry: FilingEntry, deps: FilingDeps = {}): Promise<FilingResult> {
  const provider = target(entry.code);
  const last = db.prepare("SELECT ref FROM FilingAttempt WHERE companyId=? AND formCode=? AND periodEnd=? AND action='SUBMIT' AND ref IS NOT NULL ORDER BY id DESC LIMIT 1").get(companyId, logCode(entry), entry.periodEnd) as { ref: string } | undefined;
  if (!last) throw new HttpError(400, 'Šis failas iš programos dar nesiųstas');
  const access = getAccess(db, companyId, provider.id);
  const result = await provider.checkStatus(access, last.ref, deps.post ?? soapPost).catch(e => failed(e, 'CHECK', last.ref));
  db.prepare("INSERT INTO FilingAttempt(companyId,provider,formCode,periodEnd,actorId,action,result,message,ref) VALUES(?,?,?,?,?,'CHECK',?,?,?)").run(companyId, provider.id, logCode(entry), entry.periodEnd, actorId, result.result, fullMessage(result), result.ref);
  return result;
}

/** Tries the saved access data and stores the outcome. No document is sent. */
export async function testAccess(db: Database.Database, companyId: number, providerInput: unknown, deps: FilingDeps = {}): Promise<PublicCredential> {
  const id = parseProvider(providerInput) as 'VMI_EDS' | 'SODRA_EDAS';
  const access = getAccess(db, companyId, id);
  const problem = await PROVIDERS[id].testAccess(access, deps.post ?? soapPost).catch(() => 'Sistema neatsako. Pabandykite vėliau.');
  return recordAccessCheck(db, companyId, id, problem);
}
