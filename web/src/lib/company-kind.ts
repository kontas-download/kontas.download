// Legal form of a company as far as its name shows it: 'MB PAVYZDYS', 'Pavyzdys, MB', 'Mažoji bendrija „X“', 'UAB X'. The program keeps no separate field.
export type CompanyKind = 'MB' | 'COMPANY' | 'OTHER';
const word = (list: string) => new RegExp(`(^|[^\\p{L}\\p{N}])(${list})($|[^\\p{L}\\p{N}])`, 'iu');
const MB = word('MB|mažoji bendrija'), COMPANY = word('UAB|AB|uždaroji akcinė bendrovė|akcinė bendrovė');
export function companyKind(name: string | null | undefined): CompanyKind {
  if (MB.test(name || '')) return 'MB';
  return COMPANY.test(name || '') ? 'COMPANY' : 'OTHER';
}
