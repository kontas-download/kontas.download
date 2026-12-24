import qrEncoder from 'pdfmake/js/qrEnc.js';

/** A QR code as one SVG path, drawn by the encoder of the PDF library: the secret never goes to an outside service. */
export function qrPath(text: string): { size: number; path: string } {
  const [background, ...cells] = qrEncoder.measure({ qr: text, eccLevel: 'M' })._canvas, unit = cells[0].w;
  return { size: background.w / unit, path: cells.map(c => `M${c.x / unit} ${c.y / unit}h1v1h-1z`).join('') };
}
