// The small part of SOAP that the VMI EDS and Sodra EDAS services need: one POST and reading elements of the answer by local name.
// The network call is injected, so tests do not reach the network.
export interface SoapReply { status: number; text: string }
export type SoapPost = (url: string, headers: Record<string, string>, body: string) => Promise<SoapReply>;

export const soapPost: SoapPost = async (url, headers, body) => {
  // A redirect is refused: the request carries the user name and the password.
  const res = await fetch(url, { method: 'POST', headers, body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(60_000) });
  return { status: res.status, text: await res.text() };
};

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const xmlUnescape = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, name) => {
  if (name) return NAMED[name.toLowerCase()];
  const code = parseInt(hex ?? dec, hex ? 16 : 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

/** Text of the first element with this local name; null when there is none or it is empty. Works on a multipart (MTOM) answer too. */
export function xmlText(xml: string, name: string): string | null {
  const m = new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*[^/>])?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}\\s*>`).exec(xml);
  return m ? xmlUnescape(m[1].replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, '$1')).trim() || null : null;
}

/** True when the connection was never opened, so the other side certainly received nothing. */
export function neverSent(error: unknown): boolean {
  const code = String((error as { cause?: { code?: unknown } })?.cause?.code ?? '');
  return ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(code) || /CERT|TLS|SSL/.test(code);
}

export const base64 = (text: string) => Buffer.from(text.replace(/^﻿/, ''), 'utf8').toString('base64');
