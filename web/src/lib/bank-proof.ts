// What a bank row is supported by. Used by the bank page in the browser, so it must not import server code.
//  DOC     - linked to invoices or purchases for the whole amount
//  PART    - linked, but a part of the amount is still open
//  TYPE    - the kind of payment explains it (taxes, social insurance, wages, bank fees, own transfers): its basis is a declaration,
//            payroll, a contract or the statement itself, there is no purchase document to link
//  MISSING - a document is expected and none is linked
//  OLD     - history taken over from the previous service, where payments were never linked to documents
export type BankProof = 'DOC' | 'PART' | 'TYPE' | 'MISSING' | 'OLD';
export interface ProofRow { sum: number; counterAccount?: string | null; clientName?: string | null; allocated?: number | null; externalId?: number | null }

const BANK = /(^|[^a-z])(swedbank|seb|luminor|citadele|artea|siauliu bankas|revolut|paysera)([^a-z]|$)/;
const isBank = (name: string | null | undefined) => BANK.test((name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());

export const usualCounter = (sum: number) => (sum > 0 ? '2410' : '4430');
export const counterOf = (row: ProofRow) => row.counterAccount || usualCounter(Number(row.sum));

export function bankProof(row: ProofRow): BankProof {
  const total = Math.round(Math.abs(Number(row.sum)) * 100), linked = Math.round(Number(row.allocated || 0) * 100);
  if (linked > 0) return linked >= total ? 'DOC' : 'PART';
  const account = counterOf(row);
  // An expense account alone proves nothing: only the bank's own fees are documented by its statement.
  if (account !== usualCounter(Number(row.sum)) && (!account.startsWith('6') || isBank(row.clientName))) return 'TYPE';
  return row.externalId ? 'OLD' : 'MISSING';
}
