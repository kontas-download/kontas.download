import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { renderPdf } from './invoice-pdf';
import { BALANCE, INCOME, type FormLine } from './annual-statement-forms';
import type { AnnualDraft } from './annual-statements';

const NBSP = '\u00a0';
const MONTHS = ['sausio', 'vasario', 'kovo', 'balandžio', 'gegužės', 'birželio', 'liepos', 'rugpjūčio', 'rugsėjo', 'spalio', 'lapkričio', 'gruodžio'];
export const longDate = (iso: string) => `${iso.slice(0, 4)} m. ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))} d.`;

const layout = { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#475569', vLineColor: () => '#475569', paddingTop: () => 3, paddingBottom: () => 3 };
const small = (text: string): Content => ({ text, fontSize: 7, color: '#475569', alignment: 'center' });

/** The annual statements in the official form, in Lithuanian: balance sheet, income statement and notes. Not approved = marked as a draft. */
export function annualDefinition(d: AnnualDraft): TDocumentDefinitions {
  const digits = d.precision === 'CENT' ? 2 : 0;
  // Expenses and losses go in brackets, as the note of the form asks.
  const n = (v: number) => {
    const text = Math.abs(v).toFixed(digits).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d)(?=,|$))/g, NBSP);
    return v < 0 ? `(${text})` : text;
  };
  const val = (key: string) => d.details[key] || '';
  const end = `${d.year}-12-31`, period = `${d.year}-01-01 – ${end}`;
  const unit = d.precision === 'CENT' ? 'eurai ir centai' : 'eurai';
  const approval = d.approvedOn ? `PATVIRTINTA\n${longDate(d.approvedOn)}${d.approvalDocument ? `\n${d.approvalDocument}` : ''}` : '(tvirtinimo žyma)';

  const top = (title: string): Content[] => [
    { text: `${d.company.name}${d.company.code ? `, įmonės kodas ${d.company.code}` : ''}`, bold: true, fontSize: 11, alignment: 'center' },
    { text: `${d.company.address ? `${d.company.address}, ` : ''}duomenys kaupiami ir saugomi Juridinių asmenų registre`, fontSize: 9, alignment: 'center' },
    ...(val('legalStatus') ? [{ text: `Teisinis statusas: ${val('legalStatus')}`, fontSize: 9, alignment: 'center' as const }] : []),
    { text: approval, fontSize: 9, margin: [330, 8, 0, 8] },
    { text: title, bold: true, fontSize: 13, alignment: 'center' },
    { text: `${val('preparedOn') || '____________'}${val('documentNo') ? ` Nr. ${val('documentNo')}` : ''}`, alignment: 'center', margin: [0, 4, 0, 0] },
    small('(ataskaitos sudarymo data)'),
    { columns: [{ stack: [{ text: period, alignment: 'center' }, small('(ataskaitinis laikotarpis)')] }, { stack: [{ text: unit, alignment: 'center' }, small('(ataskaitos tikslumo lygis ir valiuta)')] }], margin: [0, 6, 0, 8] },
  ];
  const table = (lines: FormLine[]): Content => {
    const right = (text: string, bold: boolean): TableCell => ({ text, bold, alignment: 'right', noWrap: true });
    const header = ['Eil. Nr.', 'Straipsniai', 'Pastabos Nr.', 'Ataskaitinis laikotarpis', 'Praėjęs ataskaitinis laikotarpis'];
    return { table: { headerRows: 1, dontBreakRows: true, widths: [28, '*', 46, 78, 78], body: [
      header.map((text): TableCell => ({ text, bold: true, fontSize: 8, alignment: 'center' })),
      ...lines.map((l): TableCell[] => {
        const bold = Boolean(l.sum || l.heading) || /^[A-Z]\.$/.test(l.no);
        const amounts = l.heading ? ['', ''] : [n(d.values[l.id] ?? 0), d.previousFrom === 'NONE' ? '' : n(d.previous[l.id] ?? 0)];
        return [{ text: l.no, bold }, { text: l.label.lt, bold }, '', right(amounts[0], bold), right(amounts[1], bold)];
      }),
    ] }, layout };
  };
  const person = (title: string, name: string, hint: string): Content => ({ unbreakable: true, margin: [0, 14, 0, 0], columnGap: 16, columns: [
    ...([[title, hint, 190], ['', '(parašas)', 110], [name, '(vardas ir pavardė)', '*']] as [string, string, number | '*'][]).map(([text, label, width]) => ({ width, stack: [
      { text: text || ' ', alignment: 'center' as const }, { canvas: [{ type: 'line' as const, x1: 0, y1: 0, x2: width === '*' ? 175 : width, y2: 0, lineWidth: 0.5 }] }, small(label)] })),
  ] });
  // Made anew for every page: pdfmake changes the nodes it lays out, so a shared one loses its text on the next page.
  const signatures = (): Content[] => [
    person(val('managerTitle'), val('managerName'), '(vadovo pareigų pavadinimas)'),
    person(val('accountantTitle'), val('accountantName'), '(vyriausiojo buhalterio (buhalterio) arba galinčio tvarkyti apskaitą kito asmens pareigų pavadinimas)'),
  ];
  const paragraph = (title: string, text: string): Content => ({ margin: [0, 0, 0, 8], stack: [{ text: title, bold: true }, { text }] });
  const given = (rows: [string, string][], numbered = false) => rows.filter(([, text]) => text).map(([title, text], i) => paragraph(numbered ? `${i + 1}. ${title}` : title, text));

  // Below the short balance sheet: information of art. 9(2) of the reporting law and, without a management report, own shares.
  const below: Content[] = d.formSet === 'MICRO' ? given([
    ['Balanse neparodyti finansiniai pasižadėjimai, garantijos, neapibrėžtieji įsipareigojimai ir turtas', val('commitments')],
    ['Pasižadėjimai, susiję su pensijomis, įmonių grupės, bendrosiomis ir asocijuotosiomis įmonėmis', val('groupCommitments')],
    ['Įmonės vadovui, valdymo ir priežiūros organų nariams išmokėti avansai, suteiktos paskolos ir garantijos', val('managerLoans')],
    ['Reikšmingi įvykiai po finansinių metų pabaigos', val('laterEvents')],
    ['Savos akcijos', val('ownShares')],
  ]) : [];
  // Notes of a small partnership: 38 VAS, p. 144.
  const notes: Content[] = d.formSet === 'MB38' ? [
    { text: '', pageBreak: 'after' },
    ...top(`${d.year} M. FINANSINIŲ ATASKAITŲ AIŠKINAMASIS RAŠTAS`),
    ...given([
      ['Bendroji informacija', [
        `${d.company.name}${d.company.code ? `, kodas ${d.company.code}` : ''}${d.company.address ? `, buveinė: ${d.company.address}` : ''}. Duomenys kaupiami ir saugomi Juridinių asmenų registre.`,
        val('registeredOn') && `Įregistravimo data: ${longDate(val('registeredOn'))}`, val('legalStatus') && `Teisinis statusas: ${val('legalStatus')}.`, val('branches') && `Filialai ir atstovybės: ${val('branches')}`,
      ].filter(Boolean).join(' ')],
      ['Veikla', val('activity')],
      ['Darbuotojai', [val('employees') && `Vidutinis darbuotojų skaičius pagal sąrašą ataskaitiniais finansiniais metais: ${val('employees').replace('.', ',')}`, val('employeesPrevious') && `praėjusiais finansiniais metais: ${val('employeesPrevious').replace('.', ',')}`].filter(Boolean).join('; ')],
      ['Apskaitos politika', `Apskaita tvarkoma ir finansinės ataskaitos sudaromos pagal 38-ąjį verslo apskaitos standartą „Neribotos civilinės atsakomybės juridinių asmenų ir mažųjų bendrijų buhalterinė apskaita ir finansinės ataskaitos“.${val('policyChange') ? ` ${val('policyChange')}` : ''}`],
      ...([['Iš narių gautini ir nariams grąžintini įnašai', 'contributions'], ['Per ataskaitinį laikotarpį nariams avansu išmokėta pelno dalis', 'advanceProfit'], ['Suteiktos garantijos', 'guarantees'], ['Kita svarbi informacija', 'other']] as const)
        .map(([title, key]): [string, string] => [title, val(key)]),
    ], true),
    ...signatures(),
  ] : [];
  return {
    pageSize: 'A4', pageMargins: [50, 36, 36, 40], defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.1 },
    info: { title: `Metinės finansinės ataskaitos ${d.year}`, author: d.company.name },
    ...(d.approvedOn ? {} : { watermark: { text: 'PROJEKTAS', color: '#94a3b8', opacity: 0.25, bold: true } }),
    footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: 'center', fontSize: 8, color: '#64748b' }),
    content: [
      ...top(`${longDate(end).toUpperCase()} BALANSAS`), table(BALANCE[d.formSet]), ...(below.length ? [{ stack: below, margin: [0, 12, 0, 0] as [number, number, number, number] }] : []), ...signatures(),
      { text: '', pageBreak: 'after' },
      ...top(`${longDate(end).toUpperCase()} PELNO (NUOSTOLIŲ) ATASKAITA`), table(INCOME[d.formSet]), ...signatures(),
      ...notes,
    ],
  };
}
export const renderAnnualStatements = (d: AnnualDraft) => renderPdf(annualDefinition(d));
