import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { renderPdf } from './invoice-pdf';
import type { VehicleReport } from './vehicles';

const n = (v: number, digits = 2) => v.toFixed(digits).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d)(?=.*,|$))/g, ' ');
const FUEL = { PETROL: 'benzinas', DIESEL: 'dyzelinas', LPG: 'dujos (SND)', ELECTRIC: 'elektra' } as const;
const layout = { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#cbd5e1', vLineColor: () => '#cbd5e1' };
const sign = (label: string): Content => ({ columns: [{ text: label, width: 150, color: '#475569' }, { stack: [{ canvas: [{ type: 'line', x1: 0, y1: 12, x2: 380, y2: 12, lineWidth: 0.5, lineColor: '#64748b' }] }, { text: '(pareigos, vardas, pavardė, parašas)', fontSize: 7, color: '#64748b' }] }], margin: [0, 10, 0, 0] });

/** The trip sheet of a vehicle for a month with the fuel consumption report. */
export function vehicleDefinition(company: { name: string; code?: string | null; address?: string | null }, r: VehicleReport): TDocumentDefinitions {
  const head = (cells: string[], rightFrom: number): TableCell[] => cells.map((text, i) => ({ text, bold: true, fillColor: '#e2e8f0', alignment: i >= rightFrom ? 'right' as const : 'left' as const }));
  const right = (text: string, bold = false): TableCell => ({ text, alignment: 'right', bold });
  const u = r.unit, eur = (v: number | null) => (v === null ? '—' : `${n(v)} EUR`);
  const line = (label: string, quantity: string, amount = ''): TableCell[] => [label, right(quantity), right(amount)];
  const norms = r.norms.filter((x, i) => x.validFrom <= `${r.month}-31` && (r.norms[i + 1] === undefined || r.norms[i + 1].validFrom > `${r.month}-01`));
  return {
    pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [36, 36, 36, 40], defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.15 }, info: { title: `Kelionės lapas ${r.vehicle.plate} ${r.month}`, author: company.name },
    footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: 'center', fontSize: 8, color: '#64748b' }),
    content: [
      { text: company.name, bold: true, fontSize: 11 }, { text: [company.code ? `Įmonės kodas ${company.code}` : '', company.address || ''].filter(Boolean).join(', '), fontSize: 8, color: '#475569' },
      { text: 'AUTOMOBILIO KELIONĖS LAPAS IR DEGALŲ SUNAUDOJIMO ATASKAITA', bold: true, fontSize: 13, alignment: 'center', margin: [0, 10, 0, 2] },
      { text: `${r.vehicle.name}, valst. Nr. ${r.vehicle.plate}, ${FUEL[r.vehicle.fuel]}, ${r.month}`, alignment: 'center' },
      { text: `Norma: ${(norms.length ? norms : r.norms.slice(0, 1)).map(x => `${n(x.norm)} ${u} / 100 km nuo ${x.validFrom}${x.orderNo ? ` (įsakymas ${x.orderNo})` : ''}`).join('; ')}`, alignment: 'center', color: '#475569', margin: [0, 0, 0, 10] },
      { table: { headerRows: 1, dontBreakRows: true, widths: [52, 100, '*', '*', 52, 52, 40, 48], body: [
        head(['Data', 'Vairuotojas', 'Maršrutas', 'Tikslas', 'Odometras nuo', 'Odometras iki', 'Km', 'Asmeninė'], 4),
        ...r.trips.map((t): TableCell[] => [t.date, t.driver, t.route, t.purpose ?? '', right(String(t.odometerFrom)), right(String(t.odometerTo)), right(String(t.km)), right(t.private ? 'taip' : '')]),
        [{ text: 'Iš viso', colSpan: 4, bold: true }, {}, {}, {}, right(String(r.odometer.from), true), right(String(r.odometer.to), true), right(String(r.km), true), right(r.privateKm ? String(r.privateKm) : '', true)],
      ] }, layout },
      ...(r.gapKm ? [{ text: `Odometro skirtumas be kelionės įrašų: ${r.gapKm} km`, margin: [0, 4, 0, 0] as [number, number, number, number] }] : []),
      { unbreakable: true, margin: [0, 12, 0, 0], columnGap: 20, columns: [
        { width: '*', table: { headerRows: 1, widths: ['*', 60, 70], body: [head(['Degalai', `Kiekis, ${u}`, 'Suma'], 1),
          line('Likutis mėnesio pradžioje', n(r.tank.opening)), line('Įpilta', n(r.tank.filled), eur(r.fills.reduce((a, f) => a + f.amount, 0))),
          line(r.tank.measured ? 'Likutis mėnesio pabaigoje (išmatuotas)' : 'Likutis mėnesio pabaigoje (apskaičiuotas pagal normą)', n(r.tank.closing)),
          line('Sunaudota pagal normą', n(r.fuel.norm)), line(r.tank.measured ? 'Sunaudota faktiškai' : 'Sunaudota (be matavimo – pagal normą)', n(r.fuel.actual)),
          line('Neviršijant normos, darbo kelionėms', n(r.fuel.work), eur(r.fuel.amounts.work)), line('Neviršijant normos, asmeninėms kelionėms', n(r.fuel.private), eur(r.fuel.amounts.private)), line('Viršijant normą', n(r.fuel.overNorm), eur(r.fuel.amounts.overNorm))] }, layout },
        { width: '*', table: { headerRows: 1, widths: [52, '*', 50, 60], body: [head(['Įpilta', 'Dokumentas', `Kiekis, ${u}`, 'Suma'], 2), ...(r.fills.length ? r.fills.map((f): TableCell[] => [f.date, f.purchase || f.note || '', right(n(f.quantity)), right(eur(f.amount))]) : [[{ text: '—', colSpan: 4 }, {}, {}, {}] as TableCell[]])] }, layout },
      ] },
      { unbreakable: true, margin: [0, 8, 0, 0], stack: [sign('Vairuotojas'), sign('Atsakingas asmuo')] },
    ],
  };
}
export const renderVehicleSheet = (company: Parameters<typeof vehicleDefinition>[0], r: VehicleReport) => renderPdf(vehicleDefinition(company, r));
