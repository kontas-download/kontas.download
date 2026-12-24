// The structure of the main menu, the settings sections and the tabs of split pages. Texts are i18n keys; icons live in the components.
export interface MenuItem { name: string; href: string; icon: string }
export interface MenuGroup { key: string; items: MenuItem[] }

export const TOP_ITEMS: MenuItem[] = [{ name: 'nav.overview', href: '/', icon: 'overview' }];
/** One page over all companies: shown when there is more than one. */
export const BUREAU_ITEM: MenuItem = { name: 'bureau.title', href: '/bureau', icon: 'company' };

export const MENU_GROUPS: MenuGroup[] = [
  { key: 'sales', items: [
    { name: 'nav.sales', href: '/invoices', icon: 'receipt' },
    { name: 'nav.offers', href: '/offers', icon: 'file' },
    { name: 'nav.recurring', href: '/recurring', icon: 'repeat' },
    { name: 'nav.receivables', href: '/receivables', icon: 'wallet' },
    { name: 'nav.clients', href: '/clients', icon: 'users' },
    { name: 'nav.reconciliation', href: '/reconciliation', icon: 'check' },
    { name: 'nav.mail', href: '/mail', icon: 'mail' },
  ] },
  { key: 'purchases', items: [
    { name: 'docs.navTitle', href: '/purchase-documents', icon: 'clip' },
    { name: 'nav.purchases', href: '/purchases', icon: 'cart' },
    { name: 'approvals.title', href: '/approvals', icon: 'check' },
    { name: 'nav.stock', href: '/stock', icon: 'package' },
  ] },
  { key: 'money', items: [
    { name: 'nav.bank', href: '/bank', icon: 'bank' },
    { name: 'nav.cash', href: '/cash', icon: 'wallet' },
  ] },
  { key: 'staff', items: [
    { name: 'nav.employees', href: '/employees', icon: 'users' },
    { name: 'nav.payroll', href: '/payroll', icon: 'wallet' },
    { name: 'nav.vacations', href: '/vacations', icon: 'calendar' },
    { name: 'nav.trips', href: '/business-trips', icon: 'pin' },
  ] },
  { key: 'books', items: [
    { name: 'nav.ledger', href: '/ledger', icon: 'book' },
    { name: 'nav.accounts', href: '/accounts', icon: 'list' },
    { name: 'nav.opening', href: '/opening-balances', icon: 'book' },
    { name: 'nav.trialBalance', href: '/trial-balance', icon: 'sheet' },
    { name: 'nav.statements', href: '/financial-statements', icon: 'trend' },
    { name: 'nav.assets', href: '/assets', icon: 'package' },
    { name: 'nav.vehicles', href: '/vehicles', icon: 'pin' },
    { name: 'nav.costObjects', href: '/cost-objects', icon: 'grid' },
    { name: 'nav.yearClose', href: '/year-close', icon: 'lock' },
    { name: 'nav.annual', href: '/annual-statements', icon: 'report' },
  ] },
  { key: 'taxes', items: [
    { name: 'nav.taxCalendar', href: '/tax-calendar', icon: 'calendar' },
    { name: 'nav.taxReports', href: '/tax-reports', icon: 'report' },
    { name: 'nav.fr0564', href: '/fr0564', icon: 'report' },
    { name: 'nav.gpm313', href: '/gpm313', icon: 'report' },
    { name: 'nav.gpm312', href: '/gpm312', icon: 'report' },
    { name: 'nav.pln204', href: '/pln204', icon: 'report' },
    { name: 'nav.sodra', href: '/sodra', icon: 'report' },
    { name: 'nav.rules', href: '/rules', icon: 'scale' },
  ] },
];
export const BOTTOM_ITEMS: MenuItem[] = [
  { name: 'nav.settings', href: '/settings', icon: 'settings' },
  { name: 'nav.help', href: '/help', icon: 'help' },
];

/** Whom a settings section affects: only me, the active company, or the whole installation. */
export type SettingsScope = 'me' | 'company' | 'program';
export interface SettingsSection { key: string; href: string; scope: SettingsScope; adminOnly?: boolean }
export const SETTINGS_SECTIONS: SettingsSection[] = [
  { key: 'mine', href: '/settings', scope: 'me' },
  { key: 'company', href: '/companies', scope: 'company' },
  { key: 'mail', href: '/settings/mail', scope: 'company' },
  { key: 'connections', href: '/settings/api', scope: 'company' },
  { key: 'automation', href: '/automation', scope: 'company' },
  { key: 'accounting', href: '/settings/accounting', scope: 'company' },
  { key: 'users', href: '/users', scope: 'program', adminOnly: true },
  { key: 'program', href: '/settings/program', scope: 'program' },
];

export const PAYROLL_TABS = [
  { key: 'payrollCalc', href: '/payroll' },
  { key: 'payrollSheets', href: '/payrolls' },
];

const within = (pathname: string, href: string) => pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));

/** The settings section of a page; `/settings` itself is only the first section, not the parent of the others. */
export const settingsSectionOf = (pathname: string) =>
  SETTINGS_SECTIONS.find(s => s.href === '/settings' ? pathname === '/settings' : within(pathname, s.href));
export const payrollTabOf = (pathname: string) => PAYROLL_TABS.find(x => within(pathname, x.href));

/** The menu entry a page belongs to: its own one, "Settings" for every settings section, "Payroll" for both payroll pages. */
export function menuHrefOf(pathname: string): string {
  if (settingsSectionOf(pathname)) return '/settings';
  if (payrollTabOf(pathname)) return '/payroll';
  const all = [...TOP_ITEMS, BUREAU_ITEM, ...MENU_GROUPS.flatMap(g => g.items), ...BOTTOM_ITEMS];
  return all.find(i => within(pathname, i.href))?.href ?? pathname;
}
export const menuGroupOf = (pathname: string) => {
  const href = menuHrefOf(pathname);
  return MENU_GROUPS.find(g => g.items.some(i => i.href === href))?.key ?? null;
};
