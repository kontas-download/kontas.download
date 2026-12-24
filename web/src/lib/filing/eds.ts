import { randomUUID } from 'node:crypto';
import type { Access } from '../api-access';
import { xmlEscape } from '../ffdata';
import { base64, xmlText, type SoapPost } from './soap';
import type { FilingDoc, FilingResult } from './types';

// VMI EDS web service (specification "Deklaracijų teikimas žiniatinklio paslauga", 2.01, docs/vmi). SubmitFile leaves the file
// unconfirmed: a person confirms it in EDS, otherwise it is deleted. CheckFileState tells what became of it.
export const EDS_URL = 'https://deklaravimas.vmi.lt/EDSWebServiceUploadFile/EDSWebServiceUploadFile.asmx';
const NS = 'http://vmi.lt/EDSUploadFile.wsdl';
const APP = 'kontas.download';

async function call(post: SoapPost, method: 'SubmitFile' | 'CheckFileState', fields: [string, string][]): Promise<string> {
  const body = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method} xmlns="${NS}">${
    fields.map(([k, v]) => `<${k}>${xmlEscape(v)}</${k}>`).join('')}</${method}></soap:Body></soap:Envelope>`;
  return (await post(EDS_URL, { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}/${method}"` }, body)).text;
}

const login = (a: Access): [string, string][] => [['AppName', APP], ['UserName', a.username], ['Password', a.password]];
const reason = (xml: string) => [xmlText(xml, 'ErrorCode'), xmlText(xml, 'Message') ?? xmlText(xml, 'faultstring')].filter(Boolean).join(': ').slice(0, 600) || null;

export async function edsSubmit(access: Access, doc: FilingDoc, post: SoapPost): Promise<FilingResult> {
  const xml = await call(post, 'SubmitFile', [['File', base64(doc.content)], ['FileName', doc.name.length <= 50 ? doc.name : 'Failas.ffdata'], ['FileDescription', doc.description.slice(0, 150)], ...login(access), ['PersonCode', doc.personCode]]);
  const ok = xmlText(xml, 'Result');
  if (ok === 'true') return { result: 'SUBMITTED', message: 'EDS gavo failą, bet deklaracija dar nepateikta: prisijunkite prie EDS ir patvirtinkite ją per 3 dienas, kitaip ji bus ištrinta.', detail: xmlText(xml, 'Message'), ref: xmlText(xml, 'FileId') };
  if (ok === 'false' || xmlText(xml, 'faultstring')) return { result: 'ERROR', message: 'EDS failo nepriėmė.', detail: reason(xml), ref: null };
  return { result: 'UNKNOWN', message: 'Neaišku, ar failas gautas: atsakymas nesuprantamas. Prieš siųsdami dar kartą patikrinkite sistemoje.', ref: null };
}

const FILE_LOST: Record<string, string> = { 30: 'Failas EDS pašalintas: deklaracija nepateikta.', 40: 'Failo patvirtinti nebegalima: terminas praėjo, deklaracija nepateikta.' };

export async function edsCheck(access: Access, ref: string, post: SoapPost): Promise<FilingResult> {
  const xml = await call(post, 'CheckFileState', [['FileId', ref], ...login(access)]);
  if (xmlText(xml, 'Result') !== 'true') return { result: 'ERROR', message: 'Nepavyko patikrinti būsenos.', detail: reason(xml), ref };
  const file = xmlText(xml, 'FileConfirmStateCode') ?? '', declaration = Number(xmlText(xml, 'DeclarationStateCode') ?? NaN);
  const detail = [xmlText(xml, 'FileStateName'), xmlText(xml, 'DeclarationStateName')].filter(Boolean).join('; ') || null;
  if (FILE_LOST[file]) return { result: 'REJECTED', message: FILE_LOST[file], detail, ref };
  if (file === '20') return { result: 'SUBMITTED', message: 'Deklaracija dar nepateikta: patvirtinkite failą EDS.', detail, ref };
  if (declaration === 21) return { result: 'ACCEPTED', message: 'VMI deklaraciją priėmė.', detail, ref };
  if (declaration === 22) return { result: 'ACCEPTED', message: 'VMI deklaraciją priėmė su klaidomis: peržiūrėkite jas EDS.', detail, ref };
  if ([100, 101, 102, 103].includes(declaration)) return { result: 'REJECTED', message: 'VMI deklaracijos nepriėmė arba ji anuliuota: peržiūrėkite priežastį EDS.', detail, ref };
  return { result: 'SUBMITTED', message: 'Failas patvirtintas, VMI deklaraciją dar tikrina.', detail, ref };
}

/** Asks about a file that does not exist: "not found" (612) is answered only to a valid user name and password. */
export async function edsTestAccess(access: Access, post: SoapPost): Promise<string | null> {
  const xml = await call(post, 'CheckFileState', [['FileId', randomUUID()], ...login(access)]);
  return xmlText(xml, 'ErrorCode')?.startsWith('612') ? null : reason(xml) ?? 'Atsakymas nesuprantamas';
}
