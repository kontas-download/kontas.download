import type { RecognizedDocument } from './recognition/types';

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const FUEL = /dyzel|diesel|benzin|petrol|dujos|\blpg\b|\bsnd\b/i;

/**
 * Corrects two misreadings of receipts, only where the document itself proves the right value:
 *  - one digit of a line amount misread (41.92 for 41.02): quantity x price gives another amount and exactly that amount makes the lines equal the printed total;
 *  - fuel receipts print "price X litres", so price and litres come swapped: a litre of fuel never costs more than 3.50 EUR.
 * Returns a copy; the stored recognition result is not changed.
 */
export function repairRecognized(x: RecognizedDocument): { document: RecognizedDocument; warnings: string[] } {
  const warnings: string[] = [];
  let lines = x.lines;
  const total = x.totals.gross;
  if (x.docKind !== 'CREDIT_NOTE' && total !== null && lines.length && lines.every(l => l.gross !== null)) {
    const sum = lines.reduce((a, l) => a + l.gross!, 0);
    if (!near(sum, total)) {
      const fixes = lines.flatMap((l, i) => {
        if (l.quantity === null || l.unitPrice === null) return [];
        const amount = r2(l.quantity * l.unitPrice);
        return amount > 0 && near(sum - l.gross! + amount, total) ? [{ i, amount }] : [];
      });
      if (fixes.length === 1) {
        const { i, amount } = fixes[0];
        warnings.push(`Eilutės „${lines[i].name || i + 1}“ suma pataisyta iš ${lines[i].gross!.toFixed(2)} į ${amount.toFixed(2)} pagal kiekį, kainą ir bendrą sumą: patikrinkite.`);
        lines = lines.map((l, n) => n === i ? { ...l, gross: amount, net: null, vat: null } : l);
      }
    }
  }
  const euro = !x.currency || x.currency.trim().toUpperCase() === 'EUR';
  lines = lines.map(l => euro && FUEL.test(l.name || '') && l.quantity !== null && l.unitPrice !== null && l.quantity > 0.3 && l.quantity <= 3.5 && l.unitPrice > 3.5
    ? { ...l, quantity: l.unitPrice, unitPrice: l.quantity } : l);
  return { document: { ...x, lines }, warnings };
}
