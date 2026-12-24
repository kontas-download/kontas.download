import type { Access } from '../api-access';
import { xmlEscape } from '../ffdata';
import { base64, xmlText, xmlUnescape, type SoapPost } from './soap';
import type { FilingDoc, FilingResult } from './types';

// Sodra EDAS DataService (docs/sodra). uploadEdasDraft stores an unsigned draft; a person signs and submits it in EDAS through the
// link the service returns. The child elements have no namespace: the schema of the service declares no elementFormDefault.
export const EDAS_URL = 'https://draudejai.sodra.lt/edas-external/services/DataService';
const TYPES = 'http://types.data.external.ws.edas.sodra.epr.lt';
const WSS = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-';

async function call(post: SoapPost, access: Access, method: string, fields: [string, string][] = []): Promise<string> {
  const token = `<wsse:Security xmlns:wsse="${WSS}wssecurity-secext-1.0.xsd" s:mustUnderstand="true"><wsse:UsernameToken><wsse:Username>${xmlEscape(access.username)}</wsse:Username><wsse:Password Type="${WSS}username-token-profile-1.0#PasswordText">${xmlEscape(access.password)}</wsse:Password></wsse:UsernameToken></wsse:Security>`;
  const body = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Header>${token}</s:Header><s:Body><t:${method} xmlns:t="${TYPES}">${
    fields.map(([k, v]) => `<${k}>${xmlEscape(v)}</${k}>`).join('')}</t:${method}></s:Body></s:Envelope>`;
  return (await post(EDAS_URL, { 'Content-Type': 'application/soap+xml; charset=UTF-8' }, body)).text;
}

const isFault = (xml: string) => /<(?:[\w.-]+:)?Fault[\s>]/.test(xml);
const reason = (xml: string) => ([xmlText(xml, 'errorCode'), xmlText(xml, 'errorMsg')].filter(Boolean).join(': ') || xmlText(xml, 'Text') || '').replace(/\s+/g, ' ').slice(0, 600) || null;

/** The service returns the address with HTML entities. Only an address of Sodra itself is passed on. */
function sodraLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(xmlUnescape(value));
    return url.protocol === 'https:' && (url.hostname === 'sodra.lt' || url.hostname.endsWith('.sodra.lt')) ? url.href : null;
  } catch { return null; }
}

export async function edasSubmit(access: Access, doc: FilingDoc, post: SoapPost): Promise<FilingResult> {
  const xml = await call(post, access, 'uploadEdasDraft', [['fileName', doc.name], ['document', base64(doc.content)]]);
  const ref = xmlText(xml, 'docUID');
  if (ref) return { result: 'SUBMITTED', message: 'EDAS išsaugojo ruošinį, bet pranešimas dar nepateiktas: atidarykite jį EDAS, pasirašykite ir pateikite.', ref, link: sodraLink(xmlText(xml, 'signingURL')) };
  if (isFault(xml)) return { result: 'ERROR', message: 'EDAS failo nepriėmė.', detail: reason(xml), ref: null };
  return { result: 'UNKNOWN', message: 'Neaišku, ar failas gautas: atsakymas nesuprantamas. Prieš siųsdami dar kartą patikrinkite sistemoje.', ref: null };
}

const STATES: Record<string, [FilingResult['result'], string]> = {
  DRF: ['SUBMITTED', 'Pranešimas dar nepateiktas: EDAS jis yra ruošinys, jį reikia pasirašyti ir pateikti.'],
  NST: ['SUBMITTED', 'Pranešimas pasirašytas, bet dar nepateiktas.'],
  PRC: ['SUBMITTED', 'Sodra pranešimą apdoroja.'],
  ARC: ['SUBMITTED', 'Pranešimas EDAS perkeltas į archyvą: rezultatą žiūrėkite EDAS.'],
  FNS: ['ACCEPTED', 'Sodra pranešimą priėmė.'],
  ERR: ['REJECTED', 'Sodra pranešimą atmetė dėl klaidų: peržiūrėkite jas EDAS.'],
};

export async function edasCheck(access: Access, ref: string, post: SoapPost): Promise<FilingResult> {
  const xml = await call(post, access, 'getDocumentStatus', [['docUID', ref]]);
  const code = xmlText(xml, 'docStatus') ?? '', state = STATES[code];
  if (!state) return { result: 'ERROR', message: 'Nepavyko patikrinti būsenos.', detail: code || reason(xml), ref };
  // The link is given out only for a document that is not submitted yet; without it the state is still useful.
  const link = code === 'DRF' ? await call(post, access, 'getDocumentLink', [['docUID', ref]]).then(x => sodraLink(xmlText(x, 'documentURL')), () => null) : null;
  return { result: state[0], message: state[1], detail: xmlText(xml, 'docStatusDescription'), ref, link };
}

export async function edasTestAccess(access: Access, post: SoapPost): Promise<string | null> {
  const xml = await call(post, access, 'getPossibleDocuments');
  return !isFault(xml) && /getPossibleDocumentsResponse/.test(xml) ? null : reason(xml) ?? 'Atsakymas nesuprantamas';
}
