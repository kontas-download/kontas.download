'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { UpdateBadge } from '@/components/UpdatePanel';
import {
  BookOpen, Building2, Calendar, ChevronDown, CircleHelp, FileCheck, FileCheck2, FileSpreadsheet, FileText, KeyRound, Landmark, LayoutDashboard, LayoutGrid, List, Lock, LogOut, Mail, MapPin,
  Menu, Package, Paperclip, PlusCircle, Receipt, RotateCcw, Scale, Settings, ShoppingCart, TrendingUp, UserCheck, Users, Wallet, X,
} from '@/components/icons';
import { CompanySwitcher } from './CompanySwitcher';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { useT } from '@/lib/i18n/client';
import { BOTTOM_ITEMS, BUREAU_ITEM, MENU_GROUPS, TOP_ITEMS, menuGroupOf, menuHrefOf, type MenuItem } from '@/lib/menu';

const ICONS: Record<string, typeof Wallet> = {
  overview: LayoutDashboard, company: Building2, receipt: Receipt, file: FileText, repeat: RotateCcw, wallet: Wallet, users: Users, check: FileCheck2, mail: Mail, clip: Paperclip, cart: ShoppingCart,
  package: Package, bank: Landmark, calendar: Calendar, pin: MapPin, book: BookOpen, list: List, sheet: FileSpreadsheet, trend: TrendingUp, grid: LayoutGrid, lock: Lock, report: FileCheck, scale: Scale,
  settings: Settings, help: CircleHelp, addon: PlusCircle,
};
const OPEN_KEY = 'menu-open-groups';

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
  // Groups kept open by the user; the group of the current page is open by itself until it is folded on that page.
  const [pinned, setPinned] = useState<string[]>([]);
  const [foldedOn, setFoldedOn] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the browser storage after hydration
    try { const saved = JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'); if (Array.isArray(saved)) setPinned(saved.filter(x => typeof x === 'string')); } catch { /* nothing saved */ }
  }, []);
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

  const extraGroup = { key: 'addons', items: extraItems.map(item => ({ ...item, icon: 'addon' })) };
  const groups = extraItems.length ? [...MENU_GROUPS, extraGroup] : MENU_GROUPS;
  const inside = (href: string) => pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
  const extra = extraItems.find(item => inside(item.href));
  const currentHref = extra?.href ?? menuHrefOf(pathname);
  const currentGroup = extra ? 'addons' : menuGroupOf(pathname);
  const current = [...TOP_ITEMS, BUREAU_ITEM, ...groups.flatMap(g => g.items), ...BOTTOM_ITEMS].find(item => item.href === currentHref);
  const badges: Record<string, { count: number; label: string }> = {
    '/approvals': { count: awaitingApprovals, label: t('approvals.navBadge', { count: awaitingApprovals }) },
    '/purchase-documents': { count: awaitingDocuments, label: t('docs.navBadge', { count: awaitingDocuments }) },
  };
  const badge = 'ml-2 min-w-5 rounded-full bg-amber-500 px-1.5 text-center text-xs font-bold leading-5 text-slate-950';
  const isOpen = (key: string) => key === currentGroup ? foldedOn !== pathname : pinned.includes(key);
  const toggle = (key: string) => {
    const opening = !isOpen(key);
    if (key === currentGroup) setFoldedOn(opening ? null : pathname);
    const next = opening ? [...pinned.filter(k => k !== key), key] : pinned.filter(k => k !== key);
    setPinned(next);
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch { /* private mode: the choice lasts until reload */ }
  };

  const renderItem = (item: MenuItem, nested = false) => {
    const isActive = item.href === currentHref;
    const Icon = ICONS[item.icon] ?? FileText;
    const waiting = badges[item.href];
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        onMouseEnter={() => router.prefetch(item.href)}
        onClick={() => setOpenOn(null)}
        aria-current={isActive ? 'page' : undefined}
        className={`flex items-center justify-between rounded-lg py-2.5 pr-3 text-sm font-medium transition-colors lg:py-1.5 ${nested ? 'pl-5' : 'pl-3'} ${isActive ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
          <span className="min-w-0 leading-snug">{t(item.name)}</span>
        </span>
        {waiting?.count > 0 && <span aria-label={waiting.label} className={badge}>{waiting.count}</span>}
      </Link>
    );
  };
  const renderGroup = (group: { key: string; items: MenuItem[] }) => {
    const shown = isOpen(group.key);
    const waiting = group.items.reduce((n, i) => n + (badges[i.href]?.count || 0), 0);
    return (
      <div key={group.key} className="space-y-0.5">
        <button type="button" onClick={() => toggle(group.key)} aria-expanded={shown} aria-controls={`menu-${group.key}`} className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800 lg:py-2">
          <span className="truncate">{t(`nav.group_${group.key}`)}</span>
          <span className="flex items-center">
            {!shown && waiting > 0 && <span className={badge}>{waiting}</span>}
            <ChevronDown aria-hidden className={`ml-2 w-4 h-4 shrink-0 text-slate-400 transition-transform ${shown ? 'rotate-180' : ''}`} />
          </span>
        </button>
        <div id={`menu-${group.key}`} hidden={!shown} className="space-y-0.5 pb-2">{group.items.map(item => renderItem(item, true))}</div>
      </div>
    );
  };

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
        <div className="space-y-0.5 pb-1">{[...TOP_ITEMS, ...((profile?.companies ?? 1) > 1 ? [BUREAU_ITEM] : [])].map(item => renderItem(item))}</div>
        {groups.map(renderGroup)}
        <div className="mt-2 space-y-0.5 border-t border-slate-800 pt-2">{BOTTOM_ITEMS.map(item => renderItem(item))}</div>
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
          aria-label={t('common.logout')}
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
