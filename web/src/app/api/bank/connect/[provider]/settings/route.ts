import { encryptSecret } from '@/lib/company-mail';
import { appBaseUrl } from '@/lib/api-access';
import { getBankApiSettings, getProvider, type BankSyncProvider } from '@/lib/bank-sync';
import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { NextResponse } from 'next/server';

// The private key is write-only: the response only says whether one is stored.
function view(companyId: number, provider: BankSyncProvider) {
  const db = getDb();
  const s = getBankApiSettings(db, companyId, provider.id);
  const base = appBaseUrl(db);
  return { applicationId: s?.applicationId ?? '', environment: s?.environment ?? 'PRODUCTION', enabled: !!s?.enabled, hasKey: !!s?.privateKeyEncrypted, redirectUrl: base ? `${base}/api/bank/connect/${provider.id}/callback` : '' };
}

export async function GET(_request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const provider = getProvider((await context.params).provider);
    return NextResponse.json(view(await getActiveCompanyId(), provider));
  } catch (err) {
    return apiError(err);
  }
}

// body: { applicationId?, privateKey? (PEM text), environment?, enabled? }
export async function PUT(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const provider = getProvider((await context.params).provider);
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    const db = getDb();
    const current = getBankApiSettings(db, companyId, provider.id);
    const applicationId = typeof body?.applicationId === 'string' ? body.applicationId.trim().slice(0, 100) : current?.applicationId ?? '';
    const environment = body?.environment === 'SANDBOX' ? 'SANDBOX' : body?.environment === 'PRODUCTION' ? 'PRODUCTION' : current?.environment ?? 'PRODUCTION';
    let keyEncrypted = current?.privateKeyEncrypted ?? '';
    if (typeof body?.privateKey === 'string' && body.privateKey.trim()) {
      if (body.privateKey.length > 20_000) throw new HttpError(400, 'Per ilgas privatus raktas');
      provider.validatePrivateKey(body.privateKey);
      keyEncrypted = encryptSecret(body.privateKey, companyId);
    }
    const enabled = typeof body?.enabled === 'boolean' ? (body.enabled ? 1 : 0) : current?.enabled ?? 0;
    if (enabled && (!applicationId || !keyEncrypted)) throw new HttpError(400, 'Įjungimui reikia programos ID ir privataus rakto');
    db.prepare("INSERT INTO BankApiSettings(companyId,provider,applicationId,privateKeyEncrypted,environment,enabled,updatedAt) VALUES(?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(companyId,provider) DO UPDATE SET applicationId=excluded.applicationId,privateKeyEncrypted=excluded.privateKeyEncrypted,environment=excluded.environment,enabled=excluded.enabled,updatedAt=excluded.updatedAt").run(companyId, provider.id, applicationId, keyEncrypted, environment, enabled);
    return NextResponse.json(view(companyId, provider));
  } catch (err) {
    return apiError(err);
  }
}
