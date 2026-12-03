import { createHash, createPrivateKey, createSign } from 'node:crypto';
import { HttpError } from '../errors';
import type { ParsedRow } from '../bank-import';
import { BankSyncError } from './types';
import type { BankSyncProvider, FetchFn, Institution, ProviderContext, RemoteSession } from './types';

// Enable Banking account information API. Every company registers its own application; the private key is stored encrypted by
// the generic layer. The fetch implementation is injectable so tests never touch the network.
export const ENABLEBANKING_ID = 'enablebanking';
export const BASE = 'https://api.enablebanking.com';
const MAX_PAGES = 200;

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/** RS256 JWT as required by Enable Banking: kid is the application id, lifetime one hour. */
export function createJwt(applicationId: string, privateKeyPem: string, now: Date = new Date()): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: applicationId }));
  const payload = b64url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 }));
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(createPrivateKey(privateKeyPem));
  return `${header}.${payload}.${b64url(signature)}`;
}

async function call(ctx: ProviderContext, path: string, options: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { Authorization: `Bearer ${createJwt(ctx.applicationId, ctx.privateKey, ctx.now)}`, Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  // PSU headers are sent either all together (user-triggered request) or not at all (background request).
  if (ctx.psu) { headers['Psu-Ip-Address'] = ctx.psu.ip; headers['Psu-User-Agent'] = ctx.psu.userAgent; }
  const query = options.query ? '?' + new URLSearchParams(options.query).toString() : '';
  const doFetch: FetchFn = ctx.fetch ?? (fetch as unknown as FetchFn);
  let res;
  try { res = await doFetch(BASE + path + query, { method: options.method || 'GET', headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) }); }
  catch { throw new BankSyncError(0, 'NETWORK', 'Nepavyko susisiekti su Enable Banking'); }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) {
    // `error` is the textual error code; `code` only repeats the HTTP status
    const code = String(json?.error ?? json?.code ?? res.status);
    const message = String(json?.message ?? json?.detail ?? `Enable Banking klaida ${res.status}`);
    throw new BankSyncError(res.status, code, res.status === 429 ? 'Bankas riboja užklausų skaičių; bandykite vėliau (po kelių valandų)' : message);
  }
  return json;
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** `seen` counts rows without a bank reference, so that two identical payments of one day keep different keys. */
export function mapTransaction(tx: any, iban: string, warnings: string[] = [], seen: Map<string, number> = new Map()): ParsedRow | null {
  if (String(tx?.status || '') !== 'BOOK') return null;
  const currency = String(tx.transaction_amount?.currency || '');
  if (currency !== 'EUR') { warnings.push(`Praleista ne EUR operacija (${currency || 'be valiutos'}): ${tx.booking_date || tx.value_date || ''}`); return null; }
  const amount = Math.abs(Number(tx.transaction_amount?.amount));
  const date = String(tx.booking_date || tx.value_date || '');
  if (!Number.isFinite(amount) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { warnings.push('Praleista operacija be datos arba sumos'); return null; }
  const debit = tx.credit_debit_indicator === 'DBIT';
  const sum = Math.round((debit ? -amount : amount) * 100) / 100;
  const clientName = String((debit ? tx.creditor?.name : tx.debtor?.name) || '').trim();
  const details = (Array.isArray(tx.remittance_information) ? tx.remittance_information : []).map((s: unknown) => String(s).trim()).filter(Boolean).join('; ');
  const counterIban = String((debit ? tx.creditor_account?.iban : tx.debtor_account?.iban) || '').replace(/\s+/g, '').toUpperCase();
  const entry = tx.entry_reference ? String(tx.entry_reference) : '';
  const reference = String(tx.reference_number || entry || '');
  // entry_reference is stable for booked rows; transaction_id is not and is never used.
  let key = `${ENABLEBANKING_ID}|${iban}|${entry}`;
  if (!entry) {
    const content = `${ENABLEBANKING_ID}|${iban}|c|${date}|${sum}|${clientName}|${details}|${reference}`;
    const n = seen.get(content) || 0;
    seen.set(content, n + 1);
    key = n ? `${content}|${n}` : content;
  }
  const hash = sha(key);
  return { date, sum, clientName, details, reference, hash, line: 0, account: iban, counterIban };
}

export const enableBanking: BankSyncProvider = {
  id: ENABLEBANKING_ID,
  label: 'Enable Banking',
  validatePrivateKey(pem) {
    try {
      if (createPrivateKey(pem).asymmetricKeyType !== 'rsa') throw new Error('not rsa');
    } catch {
      throw new HttpError(400, 'Neteisingas privatus raktas: reikalingas RSA PEM failas');
    }
  },
  async listInstitutions(ctx, country): Promise<Institution[]> {
    const json = await call(ctx, '/aspsps', { query: { country, psu_type: 'business' } });
    return ((json?.aspsps || []) as any[]).map(a => ({ name: String(a.name), country: String(a.country || country), maxConsentSeconds: Number(a.maximum_consent_validity) || 0, beta: !!a.beta }));
  },
  async startAuthorization(ctx, input) {
    const aspsp = (await this.listInstitutions(ctx, input.country)).find(a => a.name === input.institution);
    if (!aspsp) throw new HttpError(400, 'Pasirinktas bankas nepalaikomas');
    const validUntil = new Date(ctx.now.getTime() + (aspsp.maxConsentSeconds || 180 * 86400) * 1000 - 60_000).toISOString();
    const json = await call(ctx, '/auth', { method: 'POST', body: { access: { valid_until: validUntil }, aspsp: { name: input.institution, country: input.country }, state: input.state, redirect_url: input.redirectUrl, psu_type: 'business', language: 'lt' } });
    if (!json?.url) throw new HttpError(502, 'Bankas: negautas prisijungimo adresas');
    return { url: String(json.url) };
  },
  async completeAuthorization(ctx, code): Promise<RemoteSession> {
    const json = await call(ctx, '/sessions', { method: 'POST', body: { code } });
    if (!json?.session_id) throw new HttpError(502, 'Bankas: negautas sesijos numeris');
    return {
      sessionId: String(json.session_id),
      validUntil: json.access?.valid_until ?? null,
      accounts: ((json.accounts || []) as any[]).map(a => ({ uid: String(a.uid), iban: String(a.account_id?.iban || '').replace(/\s+/g, '').toUpperCase(), currency: a.currency ?? null, name: a.name ?? null })),
    };
  },
  async fetchTransactions(ctx, account, dateFrom, dateTo) {
    const load = async (period: Record<string, string>) => {
      const raw: any[] = [];
      let key: string | null = null;
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) throw new BankSyncError(0, 'TOO_MANY_PAGES', 'Per daug banko atsakymo puslapių');
        // parameters stay identical while paging; an empty page can still carry a continuation key, only null ends the loop
        const query: Record<string, string> = { ...period };
        if (key) query.continuation_key = key;
        const json = await call(ctx, `/accounts/${encodeURIComponent(account.uid)}/transactions`, { query });
        raw.push(...((json?.transactions || []) as any[]));
        key = json?.continuation_key || null;
        if (!key) return raw;
      }
    };
    let raw: any[], availableFrom: string | null | undefined;
    try { raw = await load({ date_from: dateFrom, date_to: dateTo }); }
    catch (err) {
      if (!(err instanceof BankSyncError) || err.code !== 'WRONG_TRANSACTIONS_PERIOD') throw err;
      // The bank does not go back that far: take what it has. This strategy ignores date_to, so later rows are dropped here.
      const all = await load({ date_from: dateFrom, strategy: 'longest' });
      const day = (t: any) => String(t?.booking_date || t?.value_date || '');
      availableFrom = all.map(day).filter(Boolean).sort()[0] ?? null;
      raw = all.filter(t => day(t) >= dateFrom && day(t) <= dateTo);
    }
    const warnings: string[] = [];
    const seen = new Map<string, number>();
    return { rows: raw.map(t => mapTransaction(t, account.iban, warnings, seen)).filter((r): r is ParsedRow => !!r), fetched: raw.length, warnings, availableFrom };
  },
  async sessionStatus(ctx, sessionId) {
    const json = await call(ctx, `/sessions/${encodeURIComponent(sessionId)}`);
    return String(json?.status || 'UNKNOWN');
  },
  async revoke(ctx, sessionId) {
    await call(ctx, `/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },
};
