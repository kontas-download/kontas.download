import { requireApiAccess, checkOrigin } from '@/lib/access';
import { apiError, HttpError } from '@/lib/errors';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';
import { parseBankCsv } from '@/lib/bank-import';
import { looksLikeXml, parseCamt053 } from '@/lib/bank-camt';
import { looksLikeSwedbankCsv, parseSwedbankCsv } from '@/lib/bank-swedbank-csv';
import { looksLikeMt940, parseMt940 } from '@/lib/bank-mt940';
import { bankClassifier, ledgerAccountFor } from '@/lib/bank-rules';
import { counterpartyFromDetails } from '@/lib/bank-sync/counterparty';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

// body: { csv: string, account?: string, commit?: boolean, acknowledgeOverlap?: boolean }. Without commit it only reports what would happen.
// Rows are posted like synchronized ones: to the chart account of their bank account, with the second account chosen by the rules.
export async function POST(request: Request) {
  try {
    const denied = await requireApiAccess();
    if (denied) return denied;
    const forbidden = await checkOrigin(request);
    if (forbidden) return forbidden;
    const companyId = await getActiveCompanyId();
    const body = await request.json();
    if (typeof body?.csv !== 'string' || !body.csv.trim() || body.csv.length > 8_000_000) throw new HttpError(400, 'Pateikite CSV tekstą (iki 8 MB)');
    const account = typeof body.account === 'string' && body.account.trim() ? body.account.trim().slice(0, 100) : 'Bank';
    // camt.053 (XML), MT940 (SWIFT text) or a delimited CSV statement; the format is detected from the content.
    const format = looksLikeXml(body.csv) ? 'camt.053' : looksLikeMt940(body.csv) ? 'mt940' : looksLikeSwedbankCsv(body.csv) ? 'swedbank' : 'csv';
    const parsed = format === 'camt.053' ? parseCamt053(body.csv, companyId) : format === 'mt940' ? parseMt940(body.csv, companyId) : format === 'swedbank' ? parseSwedbankCsv(body.csv, companyId) : { ...parseBankCsv(body.csv, companyId, account), statements: undefined as undefined, warnings: [] as string[] };
    const db = getDb();
    const existing = new Set((db.prepare('SELECT importHash FROM BankTransaction WHERE companyId=? AND importHash IS NOT NULL').all(companyId) as { importHash: string }[]).map(r => r.importHash));
    const fresh = parsed.rows.filter(r => !existing.has(r.hash));
    // Rows that match an existing bank transaction by date and amount but have a different key (earlier CSV import, legacy data) are probably the same booking:
    // they are skipped unless the user states that they are different ones.
    const same = new Set<string>();
    if (fresh.length) {
      const dates = fresh.map(r => r.date).sort();
      const known = new Map<string, number>();
      const query = db.prepare('SELECT date(date) d, ROUND(sum*100) c, COUNT(*) n FROM BankTransaction WHERE companyId=? AND date(date)>=? AND date(date)<=? GROUP BY d, c');
      for (const r of query.all(companyId, dates[0], dates[dates.length - 1]) as { d: string; c: number; n: number }[]) known.set(`${r.d}|${r.c}`, r.n);
      // rows of this file that are already stored (same key) explain existing rows and must not be reported as overlap
      for (const r of parsed.rows) if (existing.has(r.hash)) { const key = `${r.date}|${Math.round(r.sum * 100)}`; known.set(key, Math.max(0, (known.get(key) || 0) - 1)); }
      for (const r of fresh) { const key = `${r.date}|${Math.round(r.sum * 100)}`; const left = known.get(key) || 0; if (left > 0) { same.add(r.hash); known.set(key, left - 1); } }
    }
    const toInsert = body.acknowledgeOverlap === true ? fresh : fresh.filter(r => !same.has(r.hash));
    const summary = {
      overlap: same.size,
      format,
      statements: parsed.statements,
      warnings: parsed.warnings,
      columns: parsed.columns,
      ambiguousDirection: parsed.ambiguousDirection,
      total: parsed.rows.length,
      new: fresh.length,
      duplicates: parsed.rows.length - fresh.length,
      incoming: fresh.filter(r => r.sum > 0).length,
      outgoing: fresh.filter(r => r.sum < 0).length,
      preview: fresh.slice(0, 20).map(({ date, sum, clientName, details }) => ({ date, sum, clientName, details })),
    };
    if (parsed.errors.length) return NextResponse.json({ error: 'Faile yra klaidų; nieko neimportuota', errors: parsed.errors.slice(0, 50), ...summary }, { status: 422 });
    if (body.commit !== true) return NextResponse.json({ committed: false, ...summary });
    if (parsed.ambiguousDirection && body.acknowledgeDirection !== true) return NextResponse.json({ error: 'Visos sumos teigiamos ir nėra krypties stulpelio (D/K): išeinantys mokėjimai gali būti įrašyti kaip gaunami. Patvirtinkite, kad faile yra tik įplaukos.', ...summary }, { status: 422 });
    const batch = randomUUID();
    const insert = db.prepare("INSERT INTO BankTransaction(companyId,date,number,clientName,sum,correspondenceAccountCode,counterAccount,accountingBankInternalName,notes,importHash,importBatch) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
    const classify = bankClassifier(db, companyId);
    const connected = db.prepare('SELECT a.ledgerAccount, s.aspspName FROM BankApiAccount a JOIN BankApiSession s ON s.id=a.sessionRowId WHERE a.companyId=? AND a.iban=? ORDER BY a.enabled DESC, a.id DESC LIMIT 1');
    const banks = new Map<string, { ledger: string; name: string }>();
    const bankOf = (name: string) => {
      let bank = banks.get(name);
      if (!bank) {
        const iban = name.replace(/\s+/g, '').toUpperCase(), row = connected.get(companyId, iban) as { ledgerAccount: string; aspspName: string } | undefined;
        banks.set(name, bank = { ledger: row?.ledgerAccount ?? ledgerAccountFor(db, iban), name: row?.aspspName ?? '' });
      }
      return bank;
    };
    db.transaction(() => {
      for (const r of toInsert) {
        const name = r.account || account, bank = bankOf(name);
        const clientName = r.clientName || counterpartyFromDetails(r.details, r.sum, bank.name);
        insert.run(companyId, r.date, r.reference || null, clientName || null, r.sum, bank.ledger, classify({ sum: r.sum, clientName, notes: r.details, counterIban: r.counterIban }), name, r.details || null, r.hash, batch);
      }
    })();
    return NextResponse.json({ committed: true, batch, ...summary, inserted: toInsert.length });
  } catch (err) {
    return apiError(err);
  }
}
