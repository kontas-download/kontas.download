import { randomUUID } from 'node:crypto';
import https from 'node:https';
import { HttpError } from '../errors';
import { xmlEscape } from '../ffdata';
import { xmlText, xmlUnescape } from '../filing/soap';
import type { ImasAccess } from './access';

// The i.SAF web service of VMI i.MAS (docs/vmi/iSAF_ziniatinklio_paslauga_v2.2.pdf). The connection itself is authorised by the client
// certificate. The specification does not give the XML namespace of the messages, only the WSDL has it, and the WSDL is served only to a
// certificate holder. So every action reads the WSDL first; it also proves the certificate works before any data is sent.
export const IMAS_URL = {
  PRODUCTION: 'https://imas-ws.vmi.lt/isaf-uploader/services/uploader',
  DEMO: 'https://imas-demo.vmi.lt:8443/isaf-uploader/services/uploader',
} as const;

export interface HttpCall { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: Buffer; key: string; cert: string }
export type ImasTransport = (call: HttpCall) => Promise<{ status: number; text: string }>;

const LIMIT = 20 * 1024 * 1024;
export const imasTransport: ImasTransport = ({ url, method, headers, body, key, cert }) => new Promise((resolve, reject) => {
  const req = https.request(url, { method, headers: { ...headers, ...(body ? { 'Content-Length': String(body.length) } : {}) }, key, cert, minVersion: 'TLSv1.2', agent: false, signal: AbortSignal.timeout(60_000) }, res => {
    const parts: Buffer[] = [];
    let size = 0;
    res.on('data', (part: Buffer) => { size += part.length; if (size > LIMIT) req.destroy(new Error('too large')); else parts.push(part); });
    res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
    res.on('error', reject);
  });
  req.on('error', reject);
  req.end(body);
});

const METHODS = ['Upload', 'CheckState', 'GetRegistryNumbers', 'GetRegistryNumbersByTaxPayer', 'GetRegistryStatus', 'SubmitRegistry'] as const;
type Method = (typeof METHODS)[number];
interface Contract { namespace: string; qualified: boolean; soap12: boolean; elements: Record<Method, string>; actions: Partial<Record<Method, string>> }

const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag); return m ? xmlUnescape(m[2] ?? m[3]) : null; };

/** Reads the WSDL and the schemas it imports, from the address of the service only. Null when the messages are not described there. */
async function readContract(get: (url: string) => Promise<string>, base: string): Promise<Contract | null> {
  const queue = [`${base}?wsdl`], seen = new Set(queue), docs: string[] = [];
  while (queue.length && docs.length < 12) {
    const at = queue.shift()!, text = await get(at);
    docs.push(text);
    for (const [tag] of text.matchAll(/<(?:[\w.-]+:)?(?:import|include)\b[^>]*>/g)) {
      const location = attr(tag, 'schemaLocation') ?? attr(tag, 'location');
      if (!location || !URL.canParse(location, at)) continue;
      // The WSDL may name an internal host; only the path is taken from it.
      const found = new URL(location, at), url = new URL(found.pathname + found.search, base).href;
      if (found.pathname.startsWith('/isaf-uploader/') && !seen.has(url)) { seen.add(url); queue.push(url); }
    }
  }
  const all = docs.join('\n');
  for (const [, head, body] of all.matchAll(/<(?:[\w.-]+:)?schema\b([^>]*[^/>])>([\s\S]*?)<\/(?:[\w.-]+:)?schema\s*>/g)) {
    const namespace = attr(' ' + head, 'targetNamespace');
    const names = METHODS.map(m => [m, new RegExp(`<(?:[\\w.-]+:)?element\\b[^>]*\\sname\\s*=\\s*["'](${m}Request)["']`, 'i').exec(body)?.[1]] as const);
    if (!namespace || names.some(([, name]) => !name)) continue;
    const actions = Object.fromEntries(METHODS.map(m => {
      const operation = new RegExp(`<(?:[\\w.-]+:)?operation\\b[^>]*\\sname\\s*=\\s*["']${m}["'][^>]*>\\s*<[^>]*\\ssoapAction\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(all);
      return [m, operation ? xmlUnescape(operation[2] ?? operation[3]) : ''];
    }));
    return {
      namespace, qualified: attr(' ' + head, 'elementFormDefault') === 'qualified', elements: Object.fromEntries(names) as Record<Method, string>, actions,
      soap12: all.includes('http://schemas.xmlsoap.org/wsdl/soap12/') && !all.includes('http://schemas.xmlsoap.org/wsdl/soap/'),
    };
  }
  return null;
}

export interface ImasError { severity: string; code: string; text: string }
export const blocks = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<((?:[\\w.-]+:)?${name})(?:\\s[^>]*[^/>])?>([\\s\\S]*?)</\\1\\s*>`, 'g'))].map(m => m[2]);
/** The errors of an answer in the words of VMI, Lithuanian when given. */
export function imasErrors(xml: string): ImasError[] {
  return blocks(xml, 'error').slice(0, 50).map(e => {
    const lt = /<(?:[\w.-]+:)?description\s[^>]*locale\s*=\s*["']lt["'][^>]*>([\s\S]*?)</i.exec(e);
    const text = [lt ? xmlUnescape(lt[1]).trim() : xmlText(e, 'description'), xmlText(e, 'detail')].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 400);
    return { severity: xmlText(e, 'severity') ?? 'ERROR', code: [xmlText(e, 'errorCode'), xmlText(e, 'systemCode')].filter(Boolean).join(' '), text };
  });
}

/** VMI answered, but refused the request: nothing was done. */
export class ImasRefusal extends Error {
  constructor(readonly errors: ImasError[]) { super(errors.map(e => `${e.code} ${e.text}`).join('; ')); }
}

/** Failures of the connection before the request itself was sent. */
export function connectionProblem(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const code = String((error as { code?: unknown })?.code ?? '');
  if (code === 'EPROTO' || /^ERR_(SSL|OSSL)/.test(code)) return new HttpError(502, 'i.MAS sertifikato nepriėmė: patikrinkite, ar jis užsakytas šioje aplinkoje ir neatšauktas');
  return new HttpError(502, 'Sistema neatsako: niekas neišsiųsta. Pabandykite vėliau.');
}

export class ImasClient {
  private constructor(private readonly access: ImasAccess, private readonly transport: ImasTransport, private readonly contract: Contract) {}

  static async connect(access: ImasAccess, transport: ImasTransport): Promise<ImasClient> {
    const get = async (url: string) => {
      const reply = await transport({ url, method: 'GET', headers: {}, key: access.key, cert: access.cert });
      if (reply.status === 401 || reply.status === 403) throw new HttpError(502, 'i.MAS sertifikato nepriėmė: patikrinkite, ar jis užsakytas šioje aplinkoje ir neatšauktas');
      return reply.text;
    };
    let contract: Contract | null;
    try { contract = await readContract(get, IMAS_URL[access.environment]); } catch (error) { throw connectionProblem(error); }
    if (!contract) throw new HttpError(502, 'i.MAS paslaugos aprašymas nesuprantamas: niekas neišsiųsta');
    return new ImasClient(access, transport, contract);
  }

  private async call(method: Method, fields: [string, string][], file?: Buffer): Promise<string> {
    const { namespace, qualified, soap12, elements, actions } = this.contract;
    const p = qualified ? 'i:' : '', name = elements[method], type = soap12 ? 'application/soap+xml' : 'text/xml', action = actions[method] ?? '';
    const cid = `isaf-${randomUUID()}@kontas.download`;
    const data = file ? `<${p}data><xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:${cid}"/></${p}data>` : '';
    const envelope = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="${soap12 ? 'http://www.w3.org/2003/05/soap-envelope' : 'http://schemas.xmlsoap.org/soap/envelope/'}"><s:Body><i:${name} xmlns:i="${xmlEscape(namespace)}">${data}${
      fields.map(([k, v]) => `<${p}${k}>${xmlEscape(v)}</${p}${k}>`).join('')}</i:${name}></s:Body></s:Envelope>`;
    let contentType = soap12 ? `${type}; charset=UTF-8; action="${action}"` : `${type}; charset=UTF-8`, body = Buffer.from(envelope, 'utf8');
    if (file) {
      // MTOM: the file travels as a separate part next to the message.
      const boundary = `kontas-${randomUUID()}`, root = `root-${randomUUID()}@kontas.download`;
      contentType = `multipart/related; type="application/xop+xml"; start="<${root}>"; start-info="${type}"; boundary="${boundary}"`;
      body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/xop+xml; charset=UTF-8; type="${type}"\r\nContent-Transfer-Encoding: 8bit\r\nContent-ID: <${root}>\r\n\r\n`), body,
        Buffer.from(`\r\n--${boundary}\r\nContent-Type: application/xml\r\nContent-Transfer-Encoding: binary\r\nContent-ID: <${cid}>\r\n\r\n`), file,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    }
    const headers: Record<string, string> = { 'Content-Type': contentType, 'MIME-Version': '1.0', ...(soap12 ? {} : { SOAPAction: `"${action}"` }) };
    const { text } = await this.transport({ url: IMAS_URL[this.access.environment], method: 'POST', headers, body, key: this.access.key, cert: this.access.cert });
    const status = xmlText(text, 'operationStatus');
    // A file or a register with errors is still an answer about its state.
    if (status === 'SUCCESS' || (method === 'CheckState' && xmlText(text, 'state')) || (method === 'GetRegistryStatus' && xmlText(text, 'registryStatus'))) return text;
    if (status === 'ERROR') throw new ImasRefusal(imasErrors(text));
    const fault = xmlText(text, 'faultstring') ?? (/<(?:[\w.-]+:)?Fault[\s>]/.test(text) ? xmlText(text, 'Text') : null);
    if (fault) throw new ImasRefusal([{ severity: 'ERROR', code: 'SOAP', text: fault.slice(0, 400) }]);
    throw new Error('unreadable answer');
  }

  /** Returns the number i.MAS gave to the file. */
  async upload(file: Buffer, requestNumber: string): Promise<string | null> {
    return xmlText(await this.call('Upload', [['requestNumber', requestNumber]], file), 'trackingNumber');
  }

  async fileState(ref: { trackingNumber: string | null; requestNumber: string }): Promise<{ state: string; errors: ImasError[] }> {
    const xml = await this.call('CheckState', [ref.trackingNumber ? ['trackingNumber', ref.trackingNumber] : ['requestNumber', ref.requestNumber]]);
    return { state: xmlText(xml, 'state') ?? '', errors: imasErrors(xml) };
  }

  /** The registers of one taxpayer for exactly this period, removed ones left out. `own`: the answer does not name the taxpayer. */
  async registers(taxpayer: string, start: string, end: string): Promise<{ list: Register[]; own: boolean }> {
    const period: [string, string][] = [['SelectionStartDate', start], ['SelectionEndDate', end]];
    let xml: string, own = false;
    try { xml = await this.call('GetRegistryNumbersByTaxPayer', [...period, ['RegistrationNumber', taxpayer]]); }
    catch (error) {
      if (!(error instanceof ImasRefusal) || !error.errors.some(e => e.code.includes('PROXY_INFO_MISMATCH'))) throw error;
      own = true; xml = await this.call('GetRegistryNumbers', period);
    }
    if (!own && xmlText(xml, 'RegistrationNumber') !== taxpayer) throw new Error('another taxpayer');
    const list = blocks(xml, 'registry').map(r => ({ number: xmlText(r, 'registryNumber') ?? '', type: xmlText(r, 'registryType') ?? '', status: xmlText(r, 'registryStatus') ?? '', start: xmlText(r, 'SelectionStartDate')?.slice(0, 10), end: xmlText(r, 'SelectionEndDate')?.slice(0, 10), cancelled: xmlText(r, 'cancelled') }));
    return { own, list: list.filter(r => r.number && r.cancelled !== 'true' && r.start === start && r.end === end).map(({ number, type, status }) => ({ number, type, status, errors: [] })) };
  }

  async registerStatus(number: string): Promise<{ status: string; errors: ImasError[]; parts: { ref: string[]; source: string }[] }> {
    const xml = await this.call('GetRegistryStatus', [['registryNumber', number]]);
    const parts = blocks(xml, 'part').filter(p => xmlText(p, 'cancelled') !== 'true').map(p => ({ ref: [xmlText(p, 'trackingNumber'), xmlText(p, 'requestNumber')].filter((x): x is string => Boolean(x)), source: xmlText(p, 'RegistryPartSource') ?? '' }));
    return { status: xmlText(xml, 'registryStatus') ?? '', errors: imasErrors(xml), parts };
  }

  async submit(number: string): Promise<string> {
    return xmlText(await this.call('SubmitRegistry', [['registryNumber', number]]), 'registryStatus') ?? 'SUBMITTED';
  }
}

export interface Register { number: string; type: string; status: string; errors: ImasError[]; foreignParts?: boolean }
