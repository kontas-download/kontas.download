import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/access';
import { getDb } from '@/lib/db';
import { getActiveCompanyId } from '@/lib/company';

// The signed-in user, the number of companies and the active one, for the sidebar and the settings tabs.
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Reikia prisijungti' }, { status: 401 });
  const { companies } = getDb().prepare('SELECT COUNT(*) AS companies FROM Company').get() as { companies: number };
  const company = companies && getDb().prepare('SELECT name FROM Company WHERE id=?').get(await getActiveCompanyId()) as { name: string } | undefined;
  return NextResponse.json({ name: user.name, email: user.email, role: user.role, companies, company: company ? company.name : '' }, { headers: { 'Cache-Control': 'no-store' } });
}
