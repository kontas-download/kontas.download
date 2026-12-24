import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { todayVilnius } from '../dates';
import { HttpError } from '../errors';
import { companyIsaf } from '../isaf-file';
import { imasAccess, imasSettings, recordImasCheck, type PublicImas } from './access';
import { connectionProblem, ImasClient, ImasRefusal, imasTransport, type ImasError, type ImasTransport, type Register } from './client';

// Filing the i.SAF registers takes three steps: the file is uploaded, i.MAS checks it and makes the registers, and a person confirms them.
// Only the confirmation files them with VMI, and only the registers the person was shown.
//   UPLOADED      the file is at i.MAS, being checked        FILE_REJECTED  i.MAS refused the file
//   READY         registers made, waiting for confirmation   BLOCKED        registers have errors, they cannot be confirmed
//   SUBMITTED     confirmed, VMI checks them                 ACCEPTED / REJECTED  the final answer
//   SENDING / UNKNOWN  no answer: it may have arrived        ERROR          nothing was done
export type IsafStage = 'NONE' | 'SENDING' | 'UPLOADED' | 'FILE_REJECTED' | 'READY' | 'BLOCKED' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'UNKNOWN' | 'ERROR';
interface Details { registers?: Register[]; errors?: ImasError[] }
export interface Transfer extends Details { id: number; at: string; action: 'UPLOAD' | 'CHECK' | 'SUBMIT'; result: IsafStage; message: string; requestNumber: string | null; trackingNumber: string | null; fileHash: string | null }
export interface IsafFiling { settings: PublicImas; stage: IsafStage; current: Transfer | null; transfers: Transfer[] }
export interface ImasDeps { transport?: ImasTransport; now?: () => number; today?: string }

const LOST = 'Neaišku, ar i.MAS gavo užklausą: ryšys nutrūko. Patikrinkite būseną.';

export function isafPeriod(start: unknown, end: unknown): { start: string; end: string } {
  if (typeof start !== 'string' || typeof end !== 'string' || !/^\d{4}-\d{2}-01$/.test(start)) throw new HttpError(400, 'i.SAF teikiamas už visą mėnesį arba pusmetį');
  const year = Number(start.slice(0, 4)), month = Number(start.slice(5, 7));
  const last = (m: number) => new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
  if (month < 1 || month > 12 || !(end === last(month) || ((month === 1 || month === 7) && end === last(month + 5)))) throw new HttpError(400, 'i.SAF teikiamas už visą mėnesį arba pusmetį');
  return { start, end };
}

function transfers(db: Database.Database, companyId: number, environment: string, start: string, end: string): Transfer[] {
  const rows = db.prepare('SELECT id,at,action,result,message,requestNumber,trackingNumber,fileHash,details FROM IsafTransfer WHERE companyId=? AND environment=? AND periodStart=? AND periodEnd=? ORDER BY id DESC LIMIT 100').all(companyId, environment, start, end) as (Transfer & { details: string })[];
  return rows.map(({ details, ...r }) => ({ ...r, ...(JSON.parse(details) as Details) }));
}

/** The last file that did or may have reached i.MAS, and what is known about it since. A failed check or a failed upload changes nothing. */
function position(list: Transfer[]) {
  const upload = list.find(t => t.action === 'UPLOAD' && t.result !== 'ERROR') ?? null;
  const current = upload && (list.find(t => t.id >= upload.id && t.result !== 'ERROR') ?? null);
  return { upload, current, stage: current?.result ?? 'NONE' as IsafStage };
}

export function isafFiling(db: Database.Database, companyId: number, start: string, end: string, now = Date.now()): IsafFiling {
  const settings = imasSettings(db, companyId, now);
  // With sending switched off the history of the real system is still shown.
  const list = transfers(db, companyId, settings.environment === 'DEMO' ? 'DEMO' : 'PRODUCTION', start, end);
  const { current, stage } = position(list);
  return { settings, stage, current, transfers: list };
}

// The time of making is in every file, so it is left out of the comparison.
const fileHash = (xml: string) => createHash('sha256').update(xml.replace(/<FileDateCreated>[^<]*<\/FileDateCreated>/, '')).digest('hex');

function context(db: Database.Database, companyId: number, actorId: number | null, start: string, end: string, deps: ImasDeps) {
  isafPeriod(start, end);
  const now = deps.now?.() ?? Date.now();
  const access = imasAccess(db, companyId, now);
  const list = transfers(db, companyId, access.environment, start, end);
  const log = (action: Transfer['action'], result: IsafStage, more: Partial<Transfer> = {}) => Number(db.prepare('INSERT INTO IsafTransfer(companyId,environment,periodStart,periodEnd,actorId,action,result,message,requestNumber,trackingNumber,fileHash,details) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(companyId, access.environment, start, end, actorId, action, result, more.message ?? '', more.requestNumber ?? null, more.trackingNumber ?? null, more.fileHash ?? null, JSON.stringify({ registers: more.registers, errors: more.errors })).lastInsertRowid);
  const update = (id: number, result: IsafStage, more: Partial<Transfer> = {}) => { db.prepare('UPDATE IsafTransfer SET result=?,message=?,trackingNumber=?,details=? WHERE id=?').run(result, more.message ?? '', more.trackingNumber ?? null, JSON.stringify({ registers: more.registers, errors: more.errors }), id); };
  if (list[0]?.result === 'SENDING' && now - Date.parse(list[0].at) < 180_000) throw new HttpError(409, 'Failas jau siunčiamas');
  const code = ((db.prepare('SELECT code FROM Company WHERE id=?').get(companyId) as { code: string | null }).code ?? '').trim();
  return { access, list, ...position(list), log, update, code, transport: deps.transport ?? imasTransport, done: () => isafFiling(db, companyId, start, end, now) };
}

function booksFile(db: Database.Database, companyId: number, start: string, end: string) {
  const { xml } = companyIsaf(db, companyId, start, end);
  if (!xml) throw new HttpError(400, 'Failas neparuoštas: pirmiausia ištaisykite patikrinimų klaidas');
  return xml;
}

const failure = (error: unknown): Partial<Transfer> => error instanceof ImasRefusal ? { message: 'i.MAS užklausos nepriėmė.', errors: error.errors } : { message: connectionProblem(error).message };

/** Step 1. A file sent before is replaced only with `again`: i.MAS keeps the last file of the period. */
export async function uploadIsaf(db: Database.Database, companyId: number, actorId: number | null, start: string, end: string, again = false, deps: ImasDeps = {}): Promise<IsafFiling> {
  const c = context(db, companyId, actorId, start, end, deps);
  if (end >= (deps.today ?? todayVilnius())) throw new HttpError(400, 'Laikotarpis dar nesibaigė');
  const xml = booksFile(db, companyId, start, end);
  if (!again && !['NONE', 'FILE_REJECTED'].includes(c.stage)) throw new HttpError(409, 'Šis failas jau buvo siųstas. Norėdami siųsti dar kartą, patvirtinkite tai.');
  const requestNumber = randomUUID();
  // Written before the request, so a stop in the middle leaves a trace; i.MAS can be asked about the file by this number.
  const id = c.log('UPLOAD', 'SENDING', { requestNumber, fileHash: fileHash(xml) });
  let client: ImasClient;
  try { client = await ImasClient.connect(c.access, c.transport); } catch (error) { c.update(id, 'ERROR', failure(error)); return c.done(); }
  try {
    c.update(id, 'UPLOADED', { trackingNumber: await client.upload(Buffer.from(xml.replace(/^\uFEFF/, ''), 'utf8'), requestNumber) });
  } catch (error) {
    if (error instanceof ImasRefusal) c.update(id, 'ERROR', failure(error)); else c.update(id, 'UNKNOWN', { message: LOST });
  }
  return c.done();
}

const hasErrors = (r: Register) => r.errors.some(e => e.severity === 'ERROR');
function registersStage(list: Register[]): IsafStage {
  const preparing = list.filter(r => r.status === 'PREPARING');
  if (preparing.length) return preparing.some(hasErrors) ? 'BLOCKED' : 'READY';
  if (list.some(r => r.status === 'REJECTED')) return 'REJECTED';
  return list.length && list.every(r => r.status === 'ACCEPTED') ? 'ACCEPTED' : 'SUBMITTED';
}

async function withStatus(client: ImasClient, r: Register): Promise<{ register: Register; refs: string[] }> {
  const s = await client.registerStatus(r.number);
  return { register: { number: r.number, type: r.type, status: s.status || r.status, errors: s.errors.slice(0, 30), foreignParts: s.parts.some(p => p.source.startsWith('PORTAL')) }, refs: s.parts.flatMap(p => p.ref) };
}

/** Step 2, and after the confirmation the final answer. */
export async function checkIsaf(db: Database.Database, companyId: number, actorId: number | null, start: string, end: string, deps: ImasDeps = {}): Promise<IsafFiling> {
  const c = context(db, companyId, actorId, start, end, deps);
  const { upload } = c;
  if (!upload) throw new HttpError(400, 'Šis failas iš programos dar nesiųstas');
  try {
    const client = await ImasClient.connect(c.access, c.transport);
    const submitted = c.list.find(t => t.action === 'SUBMIT' && t.id > upload.id && t.result !== 'ERROR');
    if (submitted?.registers) {
      const registers: Register[] = [];
      for (const r of submitted.registers) registers.push((await withStatus(client, r)).register);
      c.log('CHECK', registersStage(registers), { registers });
      return c.done();
    }
    const { state, errors } = await client.fileState({ trackingNumber: upload.trackingNumber, requestNumber: upload.requestNumber! });
    if (state === 'REJECTED' || state === 'UPLOAD_REJECTED') c.log('CHECK', 'FILE_REJECTED', { errors });
    else if (state !== 'ACCEPTED') c.log('CHECK', 'UPLOADED', { errors });
    else {
      const found = await client.registers(c.code, start, end);
      const registers: Register[] = [];
      for (const r of found.list.filter(x => x.status === 'PREPARING')) {
        const { register, refs } = await withStatus(client, r);
        // Without the taxpayer in the answer only a register that holds this very file is surely the right one.
        if (!found.own || refs.some(ref => ref === upload.trackingNumber || ref === upload.requestNumber)) registers.push(register);
      }
      if (registers.length) c.log('CHECK', registersStage(registers), { registers, errors });
      else c.log('CHECK', 'UPLOADED', { errors, message: 'Failas priimtas, bet i.MAS dar neparodė jo registrų. Patikrinkite vėliau arba žiūrėkite i.MAS portale.' });
    }
  } catch (error) { c.log('CHECK', 'ERROR', failure(error)); }
  return c.done();
}

/** Step 3: files with VMI exactly the registers shown by the last check. Refused when the books have changed since the upload. */
export async function submitIsaf(db: Database.Database, companyId: number, actorId: number | null, start: string, end: string, deps: ImasDeps = {}): Promise<IsafFiling> {
  const c = context(db, companyId, actorId, start, end, deps);
  if (c.stage !== 'READY' || !c.current?.registers?.length) throw new HttpError(409, 'Registrai dar neparengti pateikti: patikrinkite būseną');
  if (fileHash(booksFile(db, companyId, start, end)) !== c.upload!.fileHash) throw new HttpError(409, 'Po įkėlimo laikotarpio dokumentai pasikeitė: įkelkite failą iš naujo');
  const id = c.log('SUBMIT', 'SENDING', { registers: c.current.registers });
  const registers: Register[] = [];
  let client: ImasClient;
  try {
    client = await ImasClient.connect(c.access, c.transport);
    for (const r of c.current.registers) registers.push((await withStatus(client, r)).register);
  } catch (error) { c.update(id, 'ERROR', failure(error)); return c.done(); }
  if (registersStage(registers) === 'BLOCKED') { c.update(id, 'BLOCKED', { registers }); return c.done(); }
  let sent = 0;
  try {
    for (const r of registers) if (r.status === 'PREPARING') { r.status = await client.submit(r.number); sent++; }
    c.update(id, registersStage(registers), { registers });
  } catch (error) {
    // Nothing of it was taken only when the very first register was refused.
    if (error instanceof ImasRefusal && !sent) c.update(id, 'ERROR', { registers, ...failure(error) });
    else c.update(id, 'UNKNOWN', { registers, message: error instanceof ImasRefusal ? 'Pateikta tik dalis registrų. Patikrinkite būseną.' : LOST, errors: error instanceof ImasRefusal ? error.errors : undefined });
  }
  return c.done();
}

/** Opens the connection with the certificate and reads the description of the service. No data is sent. */
export async function testImas(db: Database.Database, companyId: number, deps: ImasDeps = {}): Promise<PublicImas> {
  const access = imasAccess(db, companyId, deps.now?.());
  const problem = await ImasClient.connect(access, deps.transport ?? imasTransport).then(() => null, error => connectionProblem(error).message);
  return recordImasCheck(db, companyId, problem);
}
