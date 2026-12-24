import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/access';
import { getDb } from '@/lib/db';

// The signed-in user and the number of companies, for the sidebar.
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Reikia prisijungti' }, { status: 401 });
  const { companies } = getDb().prepare('SELECT COUNT(*) AS companies FROM Company').get() as { companies: number };
  return NextResponse.json({ name: user.name, email: user.email, role: user.role, companies }, { headers: { 'Cache-Control': 'no-store' } });
}
