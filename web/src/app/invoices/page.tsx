import { requirePageAccess } from '@/lib/access';
import React from 'react';
import { getDb } from '@/lib/db';
import { suggestions } from '@/lib/suggestions';
import { getActiveCompany } from '@/lib/company';
import { InvoicesClient } from './InvoicesClient';
import { itemCatalog } from '@/lib/item-catalog';
import { openDocuments, salePayments } from '@/lib/payments';
import { todayVilnius } from '@/lib/dates';
import { resolveListPeriod, dateRangeSql } from '@/lib/list-period';
import { saleNumberBase } from '@/lib/sale-numbers';
import { pageTitle } from '@/lib/i18n/page-title';

export async function generateMetadata() { return { title: await pageTitle('nav.sales') }; }

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ period?: string; from?: string; to?: string }> }) {
  await requirePageAccess();
  const db = getDb();
  const company = await getActiveCompany();
  const companyId = company.id;
  // Only the chosen period is loaded (default: the last 12 months); the client switches period through the URL.
  const period = resolveListPeriod(await searchParams, todayVilnius());
  const dates = dateRangeSql('s.saleDate', period.from, period.to);

  // Load sales with pre-joined metrics and clientEmail (using indexed subqueries instead of full scans)
  const sales = db.prepare(`
    SELECT s.id, s.series, s.number, s.saleDate, s.payUntil, s.statusName, s.warehouseName,
           s.clientId, s.clientName, s.clientCode, s.clientVatCode, s.sumWithoutVat, s.vat, s.sumWithVat,
           s.notes, s.sellerIsVatPayer, s.sellerVatMode, s.docType, s.originalSaleId, s.correctionReason,
           ROUND(s.sumWithVat + COALESCE((SELECT SUM(sumWithVat) FROM Sale WHERE originalSaleId = s.id), 0), 2) as dueAmount,
           COALESCE((SELECT COUNT(*) FROM SaleItem WHERE saleId = s.id), 0) as itemCount,
           (SELECT COUNT(*) FROM DocumentComment dc WHERE dc.sourceType = 'SALE' AND dc.sourceId = s.id) as commentCount,
           -- Letters go to the correspondence e-mail when the client has one, otherwise to the official e-mail.
           COALESCE(NULLIF(TRIM(cl.correspondenceEmail),''), cl.email) as clientEmail
    FROM Sale s
    LEFT JOIN Client cl ON cl.id = s.clientId
    WHERE s.companyId = ?${dates.sql}
    ORDER BY s.saleDate DESC, s.id DESC
  `).all(companyId, ...dates.args) as any[];

  // The stored flag is only a hint: an invoice is paid when nothing is left to collect (bank payments, manual settlements),
  // so one entered after payment tracking began shows as unpaid until the money actually arrives.
  // A correction (credit or debit note) is settled through its original and keeps its own label.
  const open = new Map(openDocuments(db, companyId).filter(d => d.kind === 'SALE').map(d => [d.id, d]));
  for (const s of sales) if (s.docType !== 'KS' && s.originalSaleId == null) { s.statusName = open.has(s.id) ? 'Neapmokėta' : 'Apmokėta'; s.receivedAmount = open.get(s.id)?.paid; }

  // Pre-load items only for the initial visible 50 sales (instant first page expand)
  const initialSaleIds = sales.slice(0, 50).map(s => s.id);
  const itemsBySaleId: Record<number, any[]> = {};
  if (initialSaleIds.length > 0) {
    const placeholders = initialSaleIds.map(() => '?').join(',');
    const items = db.prepare(`SELECT * FROM SaleItem WHERE saleId IN (${placeholders}) ORDER BY id ASC`).all(...initialSaleIds) as any[];
    for (const item of items) {
      (itemsBySaleId[item.saleId] ||= []).push(item);
    }
  }

  const payments = salePayments(db, companyId);
  for (const s of sales) s.payments = payments.get(s.id) ?? [];

  // Load client list for fast autocompletion
  const clients = db.prepare(`
    SELECT id, name, code, vatCode, isVatPayer, email, correspondenceEmail, address FROM Client WHERE companyId = ? ORDER BY name ASC
  `).all(companyId) as any[];

  return (
    <InvoicesClient 
      key={`${period.from}|${period.to}`}
      period={period}
      numberBase={saleNumberBase(db, companyId)}
      initialSales={sales} 
      itemsBySaleId={itemsBySaleId} 
      company={company} 
      clientsList={clients}
      catalog={itemCatalog(db, companyId)}
      suggest={suggestions(db, companyId, ['saleSeries'])}
    />
  );
}
