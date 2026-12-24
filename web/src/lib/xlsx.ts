// A small writer of Excel workbooks (.xlsx, ECMA-376), without a library: numbers stay numbers, dates stay dates and codes stay text,
// so "007" keeps its zeros and a text starting with "=" is never run as a formula. Works in the browser and in Node.
export interface XlsxColumn { header: string; key: string; /** always two decimals, also when every amount is whole */ money?: boolean }
export interface XlsxSheet {
  name: string;
  /** lines above the table: report name, company, period */
  title?: string[];
  columns: XlsxColumn[];
  /** a row with `bold: true` is a subtotal */
  rows: Record<string, unknown>[];
  /** the last line, in bold */
  total?: Record<string, unknown>;
}
const MAX_ROWS = 1_048_576, MAX_TEXT = 32_767;
const HEADER = 1, TITLE = 2, DATE = 3, MONEY = 4, DECIMAL = 5, BOLD = 5; // style indexes below; + BOLD = the same in bold
const STYLES = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="#,##0.00######"/></numFmts>'
  + '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="11">' + [[0, 0, 0], [0, 1, 2], [0, 2, 0], [164, 0, 0], [165, 0, 0], [166, 0, 0], [0, 1, 0], [0, 1, 0], [164, 1, 0], [165, 1, 0], [166, 1, 0]]
    .map(([format, font, fill]) => `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>`).join('')
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// Characters XML 1.0 does not allow (control characters, lone surrogates) are dropped: one of them would make Excel refuse the file.
const xml = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}
/** The day number of Excel; null when the text is not a calendar date it can hold. */
export function excelDate(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?Z?)?$/.exec(text);
  if (!m) return null;
  const time = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if (new Date(time).toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}`) return null;
  const day = time / 86_400_000 + 25_569;
  return day >= 61 ? day : null; // before 1900-03-01 the calendar of Excel is off by a day
}
const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v));
const number = (v: number) => String(Number(v.toPrecision(15)));

/** Names Excel accepts: at most 31 characters, without []:*?/\, unique. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    const base = raw.replace(/[[\]:*?/\\\u0000-\u001F]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - ` (${n})`.length)} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
}

function sheetXml(sheet: XlsxSheet): string {
  const { columns } = sheet, title = sheet.title?.filter(Boolean) ?? [];
  const all = sheet.total ? [...sheet.rows, { ...sheet.total, bold: true }] : sheet.rows;
  const headerRow = title.length ? title.length + 2 : 1;
  if (headerRow + all.length > MAX_ROWS) throw new Error('Too many rows for one Excel sheet');
  // The kind of a column follows from its values: a column is dates only when every value is a date (a document number may look like one).
  const kinds = columns.map(c => {
    if (c.money) return MONEY;
    let dates = 0, others = 0, decimals = 0;
    for (const row of sheet.rows) {
      const v = row[c.key];
      if (isEmpty(v)) continue;
      if (typeof v === 'number') { others++; const part = number(v).split('.')[1]; decimals = Math.max(decimals, part ? part.length : 0); }
      else if (typeof v === 'string' && excelDate(v) !== null) dates++; else others++;
    }
    return dates && !others ? DATE : decimals === 0 ? 0 : decimals <= 2 ? MONEY : DECIMAL;
  });
  const widths = columns.map(c => Math.min(60, Math.max(10, c.header.length + 4)));
  const text = (ref: string, style: number, value: string) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value.slice(0, MAX_TEXT))}</t></is></c>`;
  const lines: string[] = title.map((line, i) => `<row r="${i + 1}">${text(`A${i + 1}`, i === 0 ? TITLE : 0, line)}</row>`);
  lines.push(`<row r="${headerRow}">${columns.map((c, i) => text(columnName(i) + headerRow, HEADER, c.header)).join('')}</row>`);
  all.forEach((row, r) => {
    const at = headerRow + 1 + r, bold = row.bold === true ? BOLD : 0;
    const cells = columns.map((c, i) => {
      const v = row[c.key], ref = columnName(i) + at;
      if (isEmpty(v)) return '';
      if (typeof v === 'number') {
        widths[i] = Math.max(widths[i], Math.min(60, number(v).length + 5));
        return `<c r="${ref}" s="${(kinds[i] === DATE ? 0 : kinds[i]) + (kinds[i] === 0 || kinds[i] === DATE ? (bold ? 6 : 0) : bold)}"><v>${number(v)}</v></c>`;
      }
      const value = typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? '1' : '0') : JSON.stringify(v);
      const day = kinds[i] === DATE ? excelDate(value) : null;
      if (day !== null) { widths[i] = Math.max(widths[i], 12); return `<c r="${ref}" s="${DATE + bold}"><v>${day}</v></c>`; }
      widths[i] = Math.max(widths[i], Math.min(60, value.length + 2));
      return text(ref, bold ? 6 : 0, value);
    }).join('');
    lines.push(`<row r="${at}">${cells}</row>`);
  });
  const last = columnName(columns.length - 1);
  return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${lines.join('')}</sheetData>`
    + (sheet.rows.length ? `<autoFilter ref="A${headerRow}:${last}${headerRow + sheet.rows.length}"/>` : '') + '</worksheet>';
}

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; } }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
/** A ZIP archive in memory; compressed where the platform can do it. */
async function zip(files: [string, string][]): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder(), parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = encoder.encode(path), data = encoder.encode(content);
    const packed = typeof CompressionStream === 'undefined' ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    // version, flags, method, time, day (1980-01-01), checksum, sizes, name length, extra length
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true); common.setUint16(4, packed === data ? 0 : 8, true); common.setUint16(8, 33, true);
    common.setUint32(10, crc32(data), true); common.setUint32(14, packed.length, true); common.setUint32(18, data.length, true); common.setUint16(22, name.length, true);
    const local = new Uint8Array(30), entry = new Uint8Array(46);
    local.set([0x50, 0x4b, 3, 4]); local.set(new Uint8Array(common.buffer), 4);
    entry.set([0x50, 0x4b, 1, 2, 20, 0]); entry.set(new Uint8Array(common.buffer), 6); new DataView(entry.buffer).setUint32(42, offset, true);
    parts.push(local, name, packed); central.push(entry, name);
    offset += 30 + name.length + packed.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const p of [...parts, ...central, new Uint8Array(end.buffer)]) { out.set(p, at); at += p.length; }
  return out;
}

export function buildXlsx(sheets: XlsxSheet[]): Promise<Uint8Array<ArrayBuffer>> {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', names = sheetNames(sheets.map(s => s.name));
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pkg = 'http://schemas.openxmlformats.org/package/2006', type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${office}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', head + STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, head + sheetXml(s)]),
  ]);
}
