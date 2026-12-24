import type Database from 'better-sqlite3';
import { HttpError } from '../errors';
import { APPROVAL_STATE } from './schema';

type Db = Database.Database;
type Who = { id: number; name: string };
export type ApprovalState = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface RouteStep { userId: number; name: string; disabled: boolean; fromAmount: number }
export interface Step { position: number; userId: number; name: string; disabled: boolean; status: ApprovalState; decidedAt: string | null }
export interface Comment { id: number; kind: 'COMMENT' | 'APPROVED' | 'REJECTED' | 'RESTARTED'; authorName: string; text: string; createdAt: string; own: boolean }
export type SourceType = 'SALE' | 'PURCHASE';
const MAX_STEPS = 10, MAX_TEXT = 2000;

export function approvalRoute(db: Db, companyId: number): RouteStep[] {
  return (db.prepare('SELECT s.userId, u.name, u.disabledAt IS NOT NULL AS disabled, s.fromAmount FROM ApprovalStep s JOIN User u ON u.id=s.userId WHERE s.companyId=? ORDER BY s.position').all(companyId) as RouteStep[])
    .map(s => ({ ...s, disabled: Boolean(s.disabled) }));
}
/**
 * Replaces the route. Purchases that are still waiting follow the new one and keep the agreements of the people who stay in it;
 * approved and rejected ones are left as they are. An empty route switches approval off.
 */
export function saveApprovalRoute(db: Db, companyId: number, actorId: number, input: unknown): RouteStep[] {
  if (!Array.isArray(input) || input.length > MAX_STEPS) throw new HttpError(400, 'Neteisingi duomenys');
  const steps = input.map(s => ({ userId: Number(s?.userId), fromAmount: Number(s?.fromAmount ?? 0) }));
  if (new Set(steps.map(s => s.userId)).size !== steps.length) throw new HttpError(400, 'Tas pats žmogus maršrute gali būti tik kartą');
  for (const s of steps) {
    if (!Number.isFinite(s.fromAmount) || s.fromAmount < 0 || s.fromAmount > 1e9) throw new HttpError(400, 'Neteisinga suma');
    if (!db.prepare('SELECT 1 FROM User WHERE id=? AND disabledAt IS NULL').get(s.userId)) throw new HttpError(400, 'Tvirtintojas turi būti aktyvus naudotojas');
  }
  return db.transaction(() => {
    const before = approvalRoute(db, companyId);
    db.prepare('DELETE FROM ApprovalStep WHERE companyId=?').run(companyId);
    steps.forEach((s, i) => db.prepare('INSERT INTO ApprovalStep(companyId,position,userId,fromAmount) VALUES(?,?,?,?)').run(companyId, i + 1, s.userId, Math.round(s.fromAmount * 100) / 100));
    if (!steps.length) db.prepare('DELETE FROM ApprovalRoute WHERE companyId=?').run(companyId);
    else if (!before.length) db.prepare('INSERT INTO ApprovalRoute(companyId,sinceId) SELECT ?, COALESCE(MAX(id),0) FROM Purchase').run(companyId);
    const waiting = db.prepare(`SELECT p.id FROM Purchase p WHERE p.companyId=? AND ${APPROVAL_STATE}='PENDING'`).all(companyId) as { id: number }[];
    for (const { id } of waiting) copyRoute(db, companyId, id, true);
    const after = approvalRoute(db, companyId), brief = (r: RouteStep[]) => JSON.stringify({ steps: r.map(s => ({ name: s.name, fromAmount: s.fromAmount })) });
    if (brief(before) !== brief(after)) db.prepare("INSERT INTO AccountingAudit(companyId,entity,recordId,action,beforeJson,afterJson,actorId) VALUES(?,'ApprovalRoute',?,'UPDATE',?,?,?)").run(companyId, companyId, brief(before), brief(after), actorId);
    return after;
  }).immediate();
}
function copyRoute(db: Db, companyId: number, purchaseId: number, keepAgreed: boolean) {
  const agreed = new Map(keepAgreed ? (db.prepare("SELECT userId, decidedAt FROM PurchaseApproval WHERE purchaseId=? AND status='APPROVED'").all(purchaseId) as { userId: number; decidedAt: string }[]).map(r => [r.userId, r.decidedAt]) : []);
  db.prepare('DELETE FROM PurchaseApproval WHERE purchaseId=?').run(purchaseId);
  db.prepare(`INSERT INTO PurchaseApproval(companyId,purchaseId,position,userId) SELECT s.companyId, p.id, s.position, s.userId
    FROM ApprovalStep s JOIN Purchase p ON p.companyId=s.companyId WHERE p.id=? AND s.companyId=? AND ABS(p.sumWithVat)>=s.fromAmount`).run(purchaseId, companyId);
  for (const [userId, at] of agreed) db.prepare("UPDATE PurchaseApproval SET status='APPROVED', decidedAt=? WHERE purchaseId=? AND userId=?").run(at, purchaseId, userId);
}

const stepsOf = (db: Db, purchaseId: number) => (db.prepare('SELECT a.position, a.userId, u.name, u.disabledAt IS NOT NULL AS disabled, a.status, a.decidedAt FROM PurchaseApproval a JOIN User u ON u.id=a.userId WHERE a.purchaseId=? ORDER BY a.position').all(purchaseId) as Step[]).map(s => ({ ...s, disabled: Boolean(s.disabled) }));
const stateOf = (steps: Step[]): ApprovalState | null => !steps.length ? null : steps.some(s => s.status === 'REJECTED') ? 'REJECTED' : steps.some(s => s.status === 'PENDING') ? 'PENDING' : 'APPROVED';
/** The step whose turn it is: the first one still waiting, unless somebody has rejected the document. */
const turnOf = (steps: Step[]) => stateOf(steps) === 'PENDING' ? steps.find(s => s.status === 'PENDING')! : null;

export const approvalState = (db: Db, purchaseId: number) => stateOf(stepsOf(db, purchaseId));

function source(db: Db, companyId: number, type: unknown, id: unknown): { type: SourceType; id: number; sum: number } {
  if ((type !== 'SALE' && type !== 'PURCHASE') || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw new HttpError(400, 'Neteisingi duomenys');
  const row = db.prepare(`SELECT id, sumWithVat AS sum FROM ${type === 'SALE' ? 'Sale' : 'Purchase'} WHERE id=? AND companyId=?`).get(Number(id), companyId) as { id: number; sum: number } | undefined;
  if (!row) throw new HttpError(404, 'Įrašas nerastas');
  return { type, id: row.id, sum: row.sum };
}
export function documentTalk(db: Db, companyId: number, userId: number, type: unknown, id: unknown) {
  const doc = source(db, companyId, type, id), steps = doc.type === 'PURCHASE' ? stepsOf(db, doc.id) : [];
  const comments = (db.prepare("SELECT id, kind, authorName, text, createdAt, userId=? AND kind='COMMENT' AS own FROM DocumentComment WHERE companyId=? AND sourceType=? AND sourceId=? ORDER BY id").all(userId, companyId, doc.type, doc.id) as Comment[]).map(c => ({ ...c, own: Boolean(c.own) }));
  return { steps, state: stateOf(steps), canDecide: turnOf(steps)?.userId === userId, comments };
}
export type Talk = ReturnType<typeof documentTalk>;

function checkText(value: unknown, required: string | null): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text && required) throw new HttpError(400, required);
  if (text.length > MAX_TEXT) throw new HttpError(400, 'Komentaras per ilgas');
  return text;
}
const write = (db: Db, companyId: number, user: Who, type: SourceType, id: number, kind: Comment['kind'], text: string) =>
  db.prepare('INSERT INTO DocumentComment(companyId,sourceType,sourceId,kind,userId,authorName,text) VALUES(?,?,?,?,?,?,?)').run(companyId, type, id, kind, user.id, user.name, text);

export function addComment(db: Db, companyId: number, user: Who, type: unknown, id: unknown, value: unknown) {
  const doc = source(db, companyId, type, id);
  write(db, companyId, user, doc.type, doc.id, 'COMMENT', checkText(value, 'Įrašykite komentarą'));
}
/** Only one's own comment; decisions stay in the history. */
export function deleteComment(db: Db, companyId: number, userId: number, id: unknown) {
  if (!db.prepare("DELETE FROM DocumentComment WHERE id=? AND companyId=? AND userId=? AND kind='COMMENT'").run(Number(id) || 0, companyId, userId).changes) throw new HttpError(404, 'Įrašas nerastas');
}
/** `seenSum`: the amount on the person's screen. If the document was changed meanwhile, the decision would be about something else. */
export function decide(db: Db, companyId: number, user: Who, id: unknown, approve: boolean, value: unknown, seenSum: unknown) {
  db.transaction(() => {
    const doc = source(db, companyId, 'PURCHASE', id), text = checkText(value, approve ? null : 'Atmesdami nurodykite priežastį');
    if (typeof seenSum !== 'number' || Math.abs(seenSum - doc.sum) > 0.004) throw new HttpError(409, 'Dokumentas pasikeitė: atnaujinkite puslapį ir peržiūrėkite jį iš naujo');
    const turn = turnOf(stepsOf(db, doc.id));
    if (turn?.userId !== user.id) throw new HttpError(409, 'Šis dokumentas dabar nelaukia jūsų sprendimo');
    db.prepare('UPDATE PurchaseApproval SET status=?, decidedAt=? WHERE purchaseId=? AND position=?').run(approve ? 'APPROVED' : 'REJECTED', new Date().toISOString(), doc.id, turn.position);
    write(db, companyId, user, 'PURCHASE', doc.id, approve ? 'APPROVED' : 'REJECTED', text);
  }).immediate();
}
/** Sends a rejected purchase round again, by the route of today. */
export function restartApproval(db: Db, companyId: number, user: Who, id: unknown, value: unknown) {
  db.transaction(() => {
    const doc = source(db, companyId, 'PURCHASE', id);
    if (stateOf(stepsOf(db, doc.id)) !== 'REJECTED') throw new HttpError(409, 'Iš naujo teikiamas tik atmestas dokumentas');
    copyRoute(db, companyId, doc.id, false);
    write(db, companyId, user, 'PURCHASE', doc.id, 'RESTARTED', checkText(value, null));
  }).immediate();
}

export interface QueueRow { id: number; series: string | null; number: string; purchaseDate: string; clientName: string | null; sumWithVat: number; notes: string | null; state: ApprovalState; mine: boolean; waitingFor: string | null; waitingDisabled: boolean }
/** Purchases that wait for somebody or were rejected; `mine` = this user's turn. */
export function approvalQueue(db: Db, companyId: number, userId: number): QueueRow[] {
  const rows = db.prepare(`SELECT p.id, p.series, p.number, p.purchaseDate, p.clientName, p.sumWithVat, p.notes, ${APPROVAL_STATE} AS state FROM Purchase p
    WHERE p.companyId=? AND p.id IN (SELECT purchaseId FROM PurchaseApproval WHERE companyId=? AND status<>'APPROVED') ORDER BY p.purchaseDate, p.id`).all(companyId, companyId) as QueueRow[];
  return rows.map(r => { const turn = turnOf(stepsOf(db, r.id)); return { ...r, mine: turn?.userId === userId, waitingFor: turn?.name ?? null, waitingDisabled: turn?.disabled ?? false }; });
}
