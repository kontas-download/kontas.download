import { REGISTRY_FROM, type RuleEntry } from './types';

// Annual financial statements: filing deadlines and the limits of a very small company. Read from the acts in force on 2026-12-24 (docs/fs);
// provisional until the accountant checks them. Earlier values are not recorded.
const CHECK = { verifiedOn: '2026-12-24', verifiedBy: 'kontas.download (automatinė peržiūra)', reviewBy: '2027-12-31' } as const;
type Given = Pick<RuleEntry, 'id' | 'topic' | 'unit' | 'value' | 'title' | 'basis' | 'example'>;
const rule = (entry: Given): RuleEntry => ({ ...entry, effectiveFrom: REGISTRY_FROM, effectiveTo: null, status: 'provisional', ...CHECK });
const LAW = 'Lietuvos Respublikos įmonių ir įmonių grupių atskaitomybės įstatymas, suvestinė redakcija nuo 2026-04-16';
const limit = (key: string, unit: RuleEntry['unit'], value: number, point: number, title: RuleEntry['title']) => rule({
  id: `statements.micro.${key}`, topic: 'statements', unit, value, title,
  basis: { actTitle: LAW, article: `4 straipsnio 1 dalies ${point} punktas (ankstesnės ribos neįrašytos)`, sourceId: 'lt-reporting-law' }, example: 'annual statements: limits of a very small company',
});

export const statementRules: RuleEntry[] = [
  rule({
    id: 'calendar.fs.mb.due', topic: 'calendar', unit: 'nextYearDate', value: '04-30',
    title: { lt: 'Mažosios bendrijos metinių ataskaitų patvirtinimo ir pateikimo registrui data (kiti metai)', ru: 'Дата утверждения и подачи годовой отчётности MB в регистр (следующий год)', en: 'Due date for approving and filing the annual statements of an MB (next year)' },
    basis: { actTitle: 'Lietuvos Respublikos mažųjų bendrijų įstatymas, suvestinė redakcija nuo 2026-01-01', article: '23 straipsnio 3 dalis: ne vėliau kaip per 4 mėnesius nuo finansinių metų pabaigos', sourceId: 'lt-mb-law' },
    example: 'annual statements: filing deadlines by legal form',
  }),
  rule({
    id: 'calendar.fs.company.due', topic: 'calendar', unit: 'nextYearDate', value: '05-31',
    title: { lt: 'UAB ir AB metinių ataskaitų pateikimo registrui data (kiti metai)', ru: 'Дата подачи годовой отчётности UAB и AB в регистр (следующий год)', en: 'Due date for filing the annual statements of UAB and AB companies (next year)' },
    basis: { actTitle: 'Lietuvos Respublikos akcinių bendrovių įstatymas, suvestinė redakcija nuo 2026-11-01', article: '58 straipsnio 3 dalis: per 5 mėnesius nuo finansinių metų pabaigos', sourceId: 'lt-companies-law' },
    example: 'annual statements: filing deadlines by legal form',
  }),
  rule({
    id: 'calendar.fs.other.days', topic: 'calendar', unit: 'factor', value: 30,
    title: { lt: 'Kitų juridinių asmenų metinių ataskaitų pateikimo registrui terminas dienomis nuo patvirtinimo', ru: 'Срок подачи годовой отчётности других юридических лиц в днях после утверждения', en: 'Days from the approval for filing the annual statements of other legal entities' },
    basis: { actTitle: 'Lietuvos Respublikos civilinis kodeksas, suvestinė redakcija nuo 2026-12-09', article: '2.66 straipsnio 4 dalis: per trisdešimt dienų nuo patvirtinimo, jei įstatymai nenumato kito termino', sourceId: 'lt-civil-code' },
    example: 'annual statements: filing deadlines by legal form',
  }),
  limit('assets', 'eur', 450_000, 1, { lt: 'Labai maža įmonė: balanse nurodyto turto vertės riba', ru: 'Очень малая компания: предел стоимости активов по балансу', en: 'Very small company: limit of total assets' }),
  limit('revenue', 'eur', 900_000, 2, { lt: 'Labai maža įmonė: pardavimo grynųjų pajamų riba', ru: 'Очень малая компания: предел чистой выручки от продаж', en: 'Very small company: limit of net sales revenue' }),
  limit('employees', 'factor', 10, 3, { lt: 'Labai maža įmonė: vidutinio metinio darbuotojų skaičiaus riba', ru: 'Очень малая компания: предел среднегодового числа работников', en: 'Very small company: limit of the average number of employees' }),
];
