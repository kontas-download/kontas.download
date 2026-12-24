import type Database from 'better-sqlite3';
import { buildIsaf } from './isaf';
import { loadTaxDocuments, standardVatIssues } from './tax-documents';

/** The i.SAF file of a company for a period. `applicable` is false when the company is not a VAT payer that files it. */
export function companyIsaf(db: Database.Database, companyId: number, start: string, end: string): { xml: string | null; issues: string[]; applicable: boolean } {
  const blocked = standardVatIssues(db, companyId, start, end);
  if (blocked.length) return { xml: null, issues: blocked, applicable: false };
  const company = db.prepare('SELECT name, code, vatCode FROM Company WHERE id=?').get(companyId) as { name: string; code: string | null; vatCode: string | null };
  const { sales, purchases } = loadTaxDocuments(db, companyId, start, end);
  return { ...buildIsaf({ company, period: { start, end }, sales, purchases, software: { company: 'kontas.download', name: 'kontas.download', version: '0.2.2' } }), applicable: true };
}
