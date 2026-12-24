'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { UpdateBadge } from '@/components/UpdatePanel';
import { 
  LayoutDashboard,
  MapPin,
  FileText,
  Receipt, 
  ShoppingCart, 
  Users, 
  Package, 
  Landmark, 
  Wallet, 
  BookOpen,
  FileSpreadsheet,
  TrendingUp,
  FileCheck,
  FileCheck2,
  Building2,
  LogOut,
  UserCheck,
  Mail,
  Bot,
  UserCog,
  KeyRound,
  CircleHelp,
  Scale,
  Settings,
  Menu,
  X
} from '@/components/icons';
import { CompanySwitcher } from './CompanySwitcher';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { useT } from '@/lib/i18n/client';

const operationItems = [
  { name: 'nav.overview', href: '/', icon: LayoutDashboard },
  { name: 'nav.sales', href: '/invoices', icon: Receipt },
  { name: 'nav.offers', href: '/offers', icon: FileText },
  { name: 'nav.recurring', href: '/recurring', icon: Receipt },
  { name: 'nav.purchases', href: '/purchases', icon: ShoppingCart },
  { name: 'docs.navTitle', href: '/purchase-documents', icon: FileCheck2 },
  { name: 'approvals.title', href: '/approvals', icon: FileCheck2 },
  { name: 'nav.clients', href: '/clients', icon: Users },
  { name: 'nav.stock', href: '/stock', icon: Package },
  { name: 'nav.bank', href: '/bank', icon: Landmark },
  { name: 'nav.cash', href: '/cash', icon: Wallet },
  { name: 'nav.receivables', href: '/receivables', icon: Wallet },
  { name: 'nav.mail', href: '/mail', icon: Mail },
  { name: 'nav.employees', href: '/employees', icon: UserCheck },
  { name: 'nav.payroll', href: '/payrolls', icon: Wallet },
  { name: 'nav.payrollRuns', href: '/payroll', icon: Wallet },
  { name: 'nav.sodra', href: '/sodra', icon: FileCheck2 },
  { name: 'nav.vacations', href: '/vacations', icon: UserCheck },
  { name: 'nav.trips', href: '/business-trips', icon: MapPin },
  { name: 'nav.vehicles', href: '/vehicles', icon: MapPin },
  { name: 'nav.assets', href: '/assets', icon: Package },
];

// One page over all companies: shown when there is more than one.
const bureauItem = { name: 'bureau.title', href: '/bureau', icon: Building2 };

const accountingItems = [
  { name: 'nav.ledger', href: '/ledger', icon: BookOpen },
  { name: 'nav.opening', href: '/opening-balances', icon: BookOpen },
  { name: 'nav.trialBalance', href: '/trial-balance', icon: FileSpreadsheet },
  { name: 'nav.statements', href: '/financial-statements', icon: TrendingUp },
  { name: 'nav.costObjects', href: '/cost-objects', icon: Package },
  { name: 'nav.taxReports', href: '/tax-reports', icon: FileCheck },
  { name: 'nav.taxCalendar', href: '/tax-calendar', icon: FileCheck2 },
  { name: 'nav.fr0564', href: '/fr0564', icon: FileCheck },
  { name: 'nav.gpm313', href: '/gpm313', icon: FileCheck },
  { name: 'nav.gpm312', href: '/gpm312', icon: FileCheck },
  { name: 'nav.pln204', href: '/pln204', icon: FileCheck },
  { name: 'nav.yearClose', href: '/year-close', icon: FileCheck2 },
  { name: 'nav.annual', href: '/annual-statements', icon: FileCheck2 },
  { name: 'nav.reconciliation', href: '/reconciliation', icon: FileCheck2 },
];

const systemItems = [
  { name: 'nav.accounts', href: '/accounts', icon: BookOpen },
  { name: 'nav.companies', href: '/companies', icon: Building2 },
];

export function Sidebar() {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  // Menu entries of optional add-ons; the list is empty unless an add-on is installed and visible to this user.
  const [profile, setProfile] = useState<{ name: string; email: string; role: string; companies: number } | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [awaitingDocuments, setAwaitingDocuments] = useState(0);
  const [awaitingApprovals, setAwaitingApprovals] = useState(0);
  const [extraItems, setExtraItems] = useState<{ name: string; href: string }[]>([]);
  const onLogin = pathname === '/login';
  // Below the lg breakpoint the menu is a drawer opened from the top bar; it closes when a page is chosen.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const drawer = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => { setOpenOn(null); opener.current?.focus(); };
  useEffect(() => {
    // Only the menu itself scrolls, never the page.
    const item = drawer.current?.querySelector<HTMLElement>('[aria-current="page"]'), nav = item?.closest('nav');
    if (!item || !nav) return;
    const at = item.getBoundingClientRect(), box = nav.getBoundingClientRect();
    if (at.top < box.top || at.bottom > box.bottom) nav.scrollTop += at.top - box.top - (box.height - at.height) / 2;
  }, [pathname, open, profile]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpenOn(null); opener.current?.focus(); } };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = before; document.removeEventListener('keydown', onKey); };
  }, [open]);
  useEffect(() => {
    if (onLogin) return;
    fetch('/api/auth/me').then(r => r.ok ? r.json() : null).then(d => setProfile(d && d.email ? { name: d.name || d.email, email: d.email, role: d.role, companies: Number(d.companies) || 1 } : null)).catch(() => setProfile(null));
  }, [onLogin]);
  useEffect(() => {
    if (pathname === '/login') return;
    fetch('/api/extensions/nav').then(r => r.ok ? r.json() : { items: [] }).then(d => setExtraItems(Array.isArray(d.items) ? d.items : [])).catch(() => setExtraItems([]));
  }, [pathname]);

  // Badge of received purchase documents that still wait for a person; refreshed on every navigation.
  useEffect(() => {
    if (pathname === '/login') return;
    fetch('/api/purchase-documents/counts').then(r => r.ok ? r.json() : null).then(d => setAwaitingDocuments(d && Number.isFinite(d.awaiting) ? d.awaiting : 0)).catch(() => setAwaitingDocuments(0));
  }, [pathname]);

  // Purchases that wait for this user's approval.
  useEffect(() => {
    if (pathname === '/login') return;
    fetch('/api/approvals/counts').then(r => r.ok ? r.json() : null).then(d => setAwaitingApprovals(d?.mine || 0)).catch(() => setAwaitingApprovals(0));
  }, [pathname]);

  // Do not render sidebar on login page
  if (pathname === '/login') {
    return null;
  }

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/login');
      router.refresh();
    } catch {
      window.location.href = '/login';
    }
  };

  const everyItem: { name: string; href: string }[] = [...operationItems, bureauItem, ...extraItems, ...accountingItems, ...systemItems, { name: 'nav.users', href: '/users' }, { name: 'nav.automation', href: '/automation' }, { name: 'nav.rules', href: '/rules' }, { name: 'nav.settings', href: '/settings' }, { name: 'nav.help', href: '/help' }];
  const isCurrent = (href: string) => pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
  const current = everyItem.find(item => isCurrent(item.href));

  const renderNavGroup = (title: string, items: typeof operationItems) => (
    <div className="space-y-1 mb-4">
      <div className="px-3 py-1.5 text-xs font-semibold text-slate-400">
        {title}
      </div>
      {items.map((item) => {
        const isActive = isCurrent(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            prefetch={false}
            onMouseEnter={() => router.prefetch(item.href)}
            onClick={() => setOpenOn(null)}
            aria-current={isActive ? 'page' : undefined}
            className={`flex items-center justify-between px-3 py-2.5 lg:py-1.5 rounded-lg text-sm font-medium transition-colors ${
              isActive
                ? 'bg-emerald-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
              <span className="truncate">{t(item.name)}</span>
            </div>
            {item.href === '/approvals' && awaitingApprovals > 0 && (
              <span aria-label={t('approvals.navBadge', { count: awaitingApprovals })} className="ml-2 min-w-5 rounded-full bg-amber-500 px-1.5 text-center text-xs font-bold leading-5 text-slate-950">{awaitingApprovals}</span>
            )}
            {item.href === '/purchase-documents' && awaitingDocuments > 0 && (
              <span aria-label={t('docs.navBadge', { count: awaitingDocuments })} className="ml-2 min-w-5 rounded-full bg-amber-500 px-1.5 text-center text-xs font-bold leading-5 text-slate-950">{awaitingDocuments}</span>
            )}
          </Link>
        );
      })}
    </div>
  );

  return (
    <>
    <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-800 bg-slate-900 px-2 lg:hidden">
      <button ref={opener} type="button" onClick={() => setOpenOn(pathname)} aria-label={t('nav.openMenu')} aria-expanded={open} aria-controls="app-menu" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-200 hover:bg-slate-800">
        <Menu className="w-6 h-6" />
      </button>
      <span className="min-w-0 flex-1 truncate text-base font-semibold text-slate-100">{current ? t(current.name) : 'kontas.download'}</span>
      <Link href="/" aria-label={t('nav.overview')} className="mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500 font-bold text-slate-950">K</Link>
    </header>
    {open && <div className="menu-fade no-print fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={close} aria-hidden="true" />}
    <aside id="app-menu" ref={drawer} className={`no-print fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-slate-800 bg-slate-900 text-slate-100 lg:sticky lg:top-0 lg:z-20 lg:h-dvh lg:w-64 ${open ? 'menu-in' : 'max-lg:hidden'}`}>
      <div className="p-4 border-b border-slate-800 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-emerald-500 flex items-center justify-center font-bold text-slate-950 text-lg shadow-md shadow-emerald-500/20">
            K
          </div>
          <div>
            <div className="font-bold text-base leading-tight tracking-tight">kontas.download</div>
            <div className="text-xs text-emerald-400 font-medium">{t('nav.tagline')}</div>
          </div>
        </Link>
        <button type="button" onClick={close} aria-label={t('nav.closeMenu')} className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 lg:hidden"><X className="w-5 h-5" /></button>
      </div>

      {/* Multi-Company Selector */}
      <CompanySwitcher />

      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {renderNavGroup(t('nav.groupOperations'), [...((profile?.companies ?? 1) > 1 ? [bureauItem] : []), ...operationItems, ...extraItems.map(item => ({ ...item, icon: Wallet }))])}
        {renderNavGroup(t('nav.groupAccounting'), accountingItems)}
        {renderNavGroup(t('nav.groupSystem'), [...systemItems, ...(profile?.role === 'admin' ? [{ name: 'nav.users', href: '/users', icon: UserCog }] : []), { name: 'nav.automation', href: '/automation', icon: Bot }, { name: 'nav.rules', href: '/rules', icon: Scale }, { name: 'nav.settings', href: '/settings', icon: Settings }, { name: 'nav.help', href: '/help', icon: CircleHelp }])}
      </nav>

      {profile?.role === 'admin' && <UpdateBadge />}

      {/* User profile & Logout */}
      <div className="p-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="w-7 h-7 rounded-full bg-slate-800 flex items-center justify-center text-emerald-400 shrink-0">
            <UserCheck className="w-4 h-4" />
          </div>
          <div className="overflow-hidden">
            <div className="text-xs font-bold text-slate-200 truncate">{profile?.name || ''}</div>
            <div className="text-xs text-emerald-400 font-medium truncate">{profile?.email || ''}</div>
            {profile && <div className="text-xs text-slate-400 truncate">{t(profile.role === 'admin' ? 'nav.roleAdmin' : 'nav.roleAccountant')}</div>}
          </div>
        </div>

        <div className="flex items-center shrink-0">
        <button
          onClick={() => { setOpenOn(null); setChangingPassword(true); }}
          title={t('users.changePassword')}
          aria-label={t('users.changePassword')}
          className="p-1.5 text-slate-400 hover:text-emerald-400 hover:bg-slate-800 rounded-lg transition-colors shrink-0"
        >
          <KeyRound className="w-4 h-4" />
        </button>
        <button
          onClick={handleLogout}
          title={t('common.logout')}
          className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-colors shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
        </div>
      </div>
    </aside>
    {changingPassword && <ChangePasswordDialog onClose={() => setChangingPassword(false)} />}
    </>
  );
}
