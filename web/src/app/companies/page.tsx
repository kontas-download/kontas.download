import { requirePageAccess } from '@/lib/access';
import React from 'react';
import { getAllCompanies, getActiveCompanyId } from '@/lib/company';
import { CompaniesClient } from './CompaniesClient';
import { pageTitle } from '@/lib/i18n/page-title';

export async function generateMetadata() { return { title: await pageTitle('nav.companies') }; }

// ?edit=ID opens the details of a company, ?control=ID its period lock and history: settings pages link here.
export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ edit?: string; control?: string }> }) {
  const { edit, control } = await searchParams;
  const user = await requirePageAccess();
  const companies = getAllCompanies();
  const activeCompanyId = await getActiveCompanyId();

  return (
    <CompaniesClient
      key={`${edit ?? ''}-${control ?? ''}`}
      openEdit={Number(edit) || null}
      openControl={Number(control) || null}
      initialCompanies={companies} 
      activeCompanyId={activeCompanyId}
      isAdmin={user.role === 'admin'}
    />
  );
}
