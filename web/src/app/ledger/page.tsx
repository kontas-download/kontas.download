import { requirePageAccess } from '@/lib/access';
import React from 'react';
import { getDb } from '@/lib/db';
import { suggestions } from '@/lib/suggestions';
import { getActiveCompanyId } from '@/lib/company';
import { LedgerClient } from './LedgerClient';
import { pageTitle } from '@/lib/i18n/page-title';

export async function generateMetadata() { return { title: await pageTitle('nav.ledger') }; }

export default async function LedgerPage() {
  await requirePageAccess();
  const db = getDb();
  const companyId = await getActiveCompanyId();

  // All entries: search, totals and exports of the page work over the whole ledger, and a part of it would give wrong sums.
  const entries = db.prepare(`
    SELECT id, date, docNumber, debitAccount, creditAccount, amount, clientName, description, sourceType, sourceId FROM GeneralEntry
    WHERE companyId = ?
    ORDER BY date DESC, id DESC
  `).all(companyId) as any[];

  const accounts = db.prepare('SELECT id, code, name FROM ChartOfAccount ORDER BY code ASC').all() as any[];

  return (
    <LedgerClient 
      initialEntries={entries} 
      accountsList={accounts}
      suggest={suggestions(db, companyId, ['clients', 'entryDescriptions'])}
    />
  );
}
