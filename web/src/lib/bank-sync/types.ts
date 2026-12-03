import type { ParsedRow } from '../bank-import';

// Provider-neutral contract of the automatic bank statement import. Enable Banking is the first implementation.
export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export interface PsuHeaders { ip: string; userAgent: string }

/** Decrypted per-company credentials plus the request environment; built by the generic layer, never stored. */
export interface ProviderContext { applicationId: string; privateKey: string; environment: string; now: Date; fetch?: FetchFn; psu?: PsuHeaders }
export interface Institution { name: string; country: string; maxConsentSeconds: number; beta: boolean }
export interface RemoteAccount { uid: string; iban: string; currency: string | null; name: string | null }
export interface RemoteSession { sessionId: string; validUntil: string | null; accounts: RemoteAccount[] }

export class BankSyncError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
  /** The bank consent is gone (expired, revoked, closed): the user has to authorize again. */
  get expired() { return /EXPIRED|REVOKED|CLOSED/i.test(this.code) || (this.status === 401 && /session/i.test(this.message)); }
}

export interface BankSyncProvider {
  id: string;
  label: string;
  /** Throws HttpError(400) when the secret is not usable by this provider. */
  validatePrivateKey(pem: string): void;
  listInstitutions(ctx: ProviderContext, country: string): Promise<Institution[]>;
  startAuthorization(ctx: ProviderContext, input: { institution: string; country: string; state: string; redirectUrl: string }): Promise<{ url: string }>;
  completeAuthorization(ctx: ProviderContext, code: string): Promise<RemoteSession>;
  /** Booked EUR rows of one account in the period, already mapped; every page is read. */
  fetchTransactions(ctx: ProviderContext, account: { uid: string; iban: string }, dateFrom: string, dateTo: string): Promise<{ rows: ParsedRow[]; fetched: number; warnings: string[]; /** Set when the bank refused the period and gave what it has: the earliest date received, null without any rows. */ availableFrom?: string | null }>;
  sessionStatus(ctx: ProviderContext, sessionId: string): Promise<string>;
  revoke(ctx: ProviderContext, sessionId: string): Promise<void>;
}
