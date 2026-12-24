import { getDb } from './db';
import { HttpError } from './errors';
import { invoiceDocument } from './invoice-document';
import { isLt, normalizedVat, partyKind } from './tax-codes';

// Sales invoice as a Peppol BIS Billing 3.0 UBL file (EN 16931), the format Lithuanian public buyers receive through SABIS.
// Sources: docs.peppol.eu/poacc/billing/3.0 (syntax trees, rules, code lists) and finmin.lrv.lt (SABIS replaced E. sąskaita on
// 2024-09-01; documents must follow the European e-invoice standard). Sending to a Peppol access point is not done here: the
// owner uploads the file or hands it to an access point provider.
// Document kinds: SF -> Invoice 380; debit note (lib/debit-notes.ts) -> Invoice 380 with a BillingReference to the original
// (383 is in the Peppol code list but no rule says it is generally accepted); KS -> CreditNote 381, amounts positive.
// VAT category by seller mode and the i.SAF code of the line; anything not mapped with certainty is refused, not guessed:
//   NON_VAT seller -> O (VATEX-EU-O; no VAT identifiers, BR-O-02);  SVS_LT -> refused.
//   STANDARD_VAT: rate > 0 without a code or with PVM1/PVM2/PVM3/PVM58 -> S;  PVM25 -> AE;  PVM5 -> E;  PVM14 -> Z;  the rest is
//   refused (margin scheme, private use, supplies outside Lithuania: PVM12, PVM13 and others do not fit a Lithuanian buyer).
// VAT amounts are those of the issued invoice (rounded per line); the validation rules accept that difference from a per-rate rounding.
export const PEPPOL_CUSTOMIZATION = 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0';
export const PEPPOL_PROFILE = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';
const LT_LEGAL_ENTITY = '0200'; // EAS: Legal entity code (Lithuania)

type Category = 'S' | 'Z' | 'E' | 'AE' | 'O';
const EXEMPTION: Partial<Record<Category, { code?: string; text: string }>> = {
  AE: { code: 'VATEX-EU-AE', text: 'Reverse charge' },
  O: { code: 'VATEX-EU-O', text: 'Not subject to VAT' },
  E: { text: 'PVM neapmokestinami sandoriai (PVMĮ 20–33 str.)' },
};
const ZERO_CODES: Record<string, Category> = { PVM25: 'AE', PVM5: 'E', PVM14: 'Z' };
const CHARGED_CODES = new Set(['PVM1', 'PVM2', 'PVM3', 'PVM58']);

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (name: string, value: string | null | undefined, attrs = '') => value === null || value === undefined || value === '' ? '' : `<cbc:${name}${attrs}>${esc(value)}</cbc:${name}>`;
const cents = (v: number) => Math.round(v * 100);
const money = (c: number) => (c / 100).toFixed(2);
const qty = (v: number) => String(Math.round(v * 1e6) / 1e6);

export interface PeppolResult { xml: string; filename: string; kind: 'Invoice' | 'CreditNote' }

export function peppolInvoice(saleId: number, companyId: number, buyerReference: unknown): PeppolResult {
  const reference = typeof buyerReference === 'string' ? buyerReference.trim() : '';
  if (!reference || reference.length > 200) throw new HttpError(400, 'Nurodykite pirkėjo nuorodą (sutarties ar užsakymo numerį, iki 200 simbolių)');
  const db = getDb();
  const doc = invoiceDocument(saleId, companyId, 'lt'); // checks totals against lines and VAT against the seller status
  const sale = db.prepare('SELECT docType, originalSaleId, clientId, currencyCode FROM Sale WHERE id=? AND companyId=?').get(saleId, companyId) as { docType: string | null; originalSaleId: number | null; clientId: number | null; currencyCode: string };
  if (doc.currency !== 'EUR') throw new HttpError(409, 'Peppol failas rengiamas tik eurais išrašytoms sąskaitoms');
  if (doc.vatMode === 'SVS_LT') throw new HttpError(409, 'SVS režimo sąskaitoms Peppol failas nerengiamas');
  const credit = sale.docType === 'KS';
  const sign = credit ? -1 : 1;
  const client = sale.clientId ? db.prepare('SELECT address, city, countryName FROM Client WHERE id=? AND companyId=?').get(sale.clientId, companyId) as { address: string | null; city: string | null; countryName: string | null } | undefined : undefined;
  const buyerParty = { country: client?.countryName ?? '', vatCode: doc.buyer.vatCode ?? '' };
  if (!isLt(buyerParty) || partyKind(buyerParty) !== 'LT') throw new HttpError(409, 'Peppol failas rengiamas tik Lietuvos pirkėjams (SABIS)');
  if (!doc.seller.code) throw new HttpError(409, 'Įmonės kortelėje nurodykite įmonės kodą');
  if (!doc.buyer.code) throw new HttpError(409, 'Pirkėjo kortelėje nurodykite įmonės kodą');
  const outOfScope = doc.vatMode === 'NON_VAT';
  const codes = new Map((db.prepare("SELECT c.itemId, c.taxCode FROM TaxLineCode c JOIN SaleItem i ON i.id=c.itemId WHERE c.companyId=? AND c.kind='SALE' AND i.saleId=?").all(companyId, saleId) as { itemId: number; taxCode: string }[]).map(r => [r.itemId, r.taxCode]));
  const rows = db.prepare('SELECT id, itemName, itemCode, quantity, price, vatRate, sumWithoutVat, sumWithVat FROM SaleItem WHERE saleId=? ORDER BY id').all(saleId) as { id: number; itemName: string; itemCode: string | null; quantity: number; price: number; vatRate: number; sumWithoutVat: number; sumWithVat: number }[];
  const lines = rows.map((r, index) => {
    const rate = Number(r.vatRate) || 0;
    let category: Category;
    if (outOfScope) category = 'O';
    else if (rate > 0) {
      const code = codes.get(r.id);
      if (code && !CHARGED_CODES.has(code)) throw new HttpError(409, `Eilutė „${r.itemName}“: i.SAF kodui ${code} Peppol failas nerengiamas`);
      category = 'S';
    } else {
      const code = codes.get(r.id);
      const mapped = code ? ZERO_CODES[code] : undefined;
      if (!mapped) throw new HttpError(409, `Eilutė „${r.itemName}“: 0 % PVM eilutei priskirkite i.SAF kodą, tinkamą Peppol failui (PVM5, PVM14 arba PVM25)`);
      category = mapped;
    }
    const net = cents(r.sumWithoutVat) * sign;
    const quantity = Number(r.quantity) * sign;
    // BR-27: the price is never negative; the sign is carried by the quantity (PEPPOL-EN16931-R120: net = quantity x price).
    const price = Math.abs(Number(r.price));
    const signedQty = net < 0 ? -Math.abs(quantity) : Math.abs(quantity);
    if (Math.abs(cents(signedQty * price) - net) > 1) throw new HttpError(409, `Eilutė „${r.itemName}“: suma nesutampa su kiekiu ir kaina`);
    const tax = category === 'S' ? cents(r.sumWithVat) * sign - net : 0;
    return { id: index + 1, name: r.itemName || 'Paslauga', code: r.itemCode, quantity: signedQty, price, net, tax, category, rate: category === 'O' ? null : rate };
  });
  const groups = new Map<string, { category: Category; rate: number | null; taxable: number; tax: number }>();
  for (const l of lines) {
    const key = `${l.category}|${l.rate ?? ''}`;
    const g = groups.get(key) ?? { category: l.category, rate: l.rate, taxable: 0, tax: 0 };
    g.taxable += l.net; g.tax += l.tax; groups.set(key, g);
  }
  const subtotals = [...groups.values()];
  // BR-CO-17 and BR-S-09 allow less than one euro between the VAT of a rate and taxable amount x rate.
  if (subtotals.some(g => Math.abs(g.tax - g.taxable * (g.rate ?? 0) / 100) >= 100)) throw new HttpError(409, 'Sąskaitos suma nesutampa su eilučių ir PVM suma');
  const lineTotal = lines.reduce((s, l) => s + l.net, 0);
  const taxTotal = subtotals.reduce((s, g) => s + g.tax, 0);
  const inclusive = lineTotal + taxTotal;
  const stored = cents(doc.total) * sign;
  const rounding = stored - inclusive;
  if (Math.abs(rounding) > 1) throw new HttpError(409, 'Sąskaitos suma nesutampa su eilučių ir PVM suma');
  if (inclusive + rounding < 0) throw new HttpError(409, 'Mokėtina suma neigiama');
  const cur = ' currencyID="EUR"';
  const amount = (name: string, c: number) => `<cbc:${name}${cur}>${money(c)}</cbc:${name}>`;
  const sellerVat = !outOfScope && doc.seller.vatCode ? normalizedVat({ vatCode: doc.seller.vatCode, country: 'LT' }) : null;
  if (!outOfScope && !sellerVat) throw new HttpError(409, 'Įmonės kortelėje nurodykite PVM mokėtojo kodą');
  const buyerVat = !outOfScope && doc.buyer.vatCode ? normalizedVat({ vatCode: doc.buyer.vatCode, country: 'LT' }) : null;
  if (subtotals.some(g => g.category === 'AE') && !buyerVat) throw new HttpError(409, 'Atvirkštiniam apmokestinimui reikia pirkėjo PVM mokėtojo kodo');
  const party = (p: { name: string; code: string | null; address: string | null; email?: string | null }, vat: string | null, city?: string | null) => `<cac:Party>`
    + `<cbc:EndpointID schemeID="${LT_LEGAL_ENTITY}">${esc(p.code as string)}</cbc:EndpointID>`
    + `<cac:PartyName>${tag('Name', p.name)}</cac:PartyName>`
    + `<cac:PostalAddress>${tag('StreetName', p.address)}${tag('CityName', city)}<cac:Country><cbc:IdentificationCode>LT</cbc:IdentificationCode></cac:Country></cac:PostalAddress>`
    + (vat ? `<cac:PartyTaxScheme>${tag('CompanyID', vat)}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : '')
    + `<cac:PartyLegalEntity>${tag('RegistrationName', p.name)}${tag('CompanyID', p.code)}</cac:PartyLegalEntity>`
    + (p.email ? `<cac:Contact>${tag('ElectronicMail', p.email)}</cac:Contact>` : '')
    + `</cac:Party>`;
  const category = (c: Category, rate: number | null, withReason: boolean, el: 'TaxCategory' | 'ClassifiedTaxCategory') => `<cac:${el}><cbc:ID>${c}</cbc:ID>${rate === null ? '' : `<cbc:Percent>${rate}</cbc:Percent>`}`
    + (withReason && EXEMPTION[c] ? `${tag('TaxExemptionReasonCode', EXEMPTION[c]!.code)}${tag('TaxExemptionReason', EXEMPTION[c]!.text)}` : '')
    + `<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:${el}>`;
  const root = credit ? 'CreditNote' : 'Invoice';
  const lineEl = credit ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyEl = credit ? 'CreditedQuantity' : 'InvoicedQuantity';
  const billing = doc.correction ? `<cac:BillingReference><cac:InvoiceDocumentReference>${tag('ID', doc.correction.originalNumber)}${tag('IssueDate', doc.correction.originalDate)}</cac:InvoiceDocumentReference></cac:BillingReference>` : '';
  const payment = !credit && doc.seller.bankIban ? `<cac:PaymentMeans><cbc:PaymentMeansCode name="SEPA credit transfer">58</cbc:PaymentMeansCode>${tag('PaymentID', doc.number)}<cac:PayeeFinancialAccount>${tag('ID', doc.seller.bankIban.replace(/\s+/g, ''))}${tag('Name', doc.seller.name)}${doc.seller.bankSwift ? `<cac:FinancialInstitutionBranch>${tag('ID', doc.seller.bankSwift)}</cac:FinancialInstitutionBranch>` : ''}</cac:PayeeFinancialAccount></cac:PaymentMeans>` : '';
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`
    + tag('CustomizationID', PEPPOL_CUSTOMIZATION) + tag('ProfileID', PEPPOL_PROFILE) + tag('ID', doc.number) + tag('IssueDate', doc.date)
    + (credit ? tag('CreditNoteTypeCode', '381') : tag('DueDate', doc.dueDate) + tag('InvoiceTypeCode', '380'))
    + tag('Note', doc.correction?.reason) + tag('DocumentCurrencyCode', 'EUR') + tag('BuyerReference', reference) + billing
    + `<cac:AccountingSupplierParty>${party(doc.seller, sellerVat)}</cac:AccountingSupplierParty>`
    + `<cac:AccountingCustomerParty>${party({ ...doc.buyer, address: client?.address ?? doc.buyer.address }, buyerVat, client?.city)}</cac:AccountingCustomerParty>`
    + payment
    + `<cac:TaxTotal>${amount('TaxAmount', taxTotal)}${subtotals.map(g => `<cac:TaxSubtotal>${amount('TaxableAmount', g.taxable)}${amount('TaxAmount', g.tax)}${category(g.category, g.rate, true, 'TaxCategory')}</cac:TaxSubtotal>`).join('')}</cac:TaxTotal>`
    + `<cac:LegalMonetaryTotal>${amount('LineExtensionAmount', lineTotal)}${amount('TaxExclusiveAmount', lineTotal)}${amount('TaxInclusiveAmount', inclusive)}${rounding ? amount('PayableRoundingAmount', rounding) : ''}${amount('PayableAmount', inclusive + rounding)}</cac:LegalMonetaryTotal>`
    + lines.map(l => `<cac:${lineEl}>${tag('ID', String(l.id))}<cbc:${qtyEl} unitCode="C62">${qty(l.quantity)}</cbc:${qtyEl}>${amount('LineExtensionAmount', l.net)}`
      + `<cac:Item>${tag('Name', l.name.slice(0, 200))}${l.code ? `<cac:SellersItemIdentification>${tag('ID', l.code)}</cac:SellersItemIdentification>` : ''}${category(l.category, l.rate, false, 'ClassifiedTaxCategory')}</cac:Item>`
      + `<cac:Price><cbc:PriceAmount${cur}>${qty(l.price)}</cbc:PriceAmount></cac:Price></cac:${lineEl}>`).join('')
    + `</${root}>\n`;
  return { xml, kind: root, filename: `${credit ? 'CreditNote' : 'Invoice'}-${doc.number.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}.xml` };
}
