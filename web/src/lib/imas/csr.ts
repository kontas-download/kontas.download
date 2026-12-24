import { generateKeyPairSync, sign } from 'node:crypto';

// A certificate signing request (PKCS#10) for i.MAS: RSA 2048 and SHA-256, as the VMI guide asks. Node has no function for it, so the
// few DER structures are written here.
const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts), n = body.length;
  const length = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const SEQ = 0x30, SET = 0x31, UTF8 = 0x0c, PRINTABLE = 0x13;
const attribute = (oid: number[], tag: number, value: string) => der(SET, der(SEQ, der(0x06, Buffer.from(oid)), der(tag, Buffer.from(value, 'utf8'))));
const SHA256_RSA = Buffer.from('300d06092a864886f70d01010b0500', 'hex');
// The standard allows 64 characters in a name.
const cut = (value: string) => Array.from(value).slice(0, 64).join('');

export interface CertificateRequest { privateKey: string; csr: string }

export function createRequest(company: { name: string; code: string }): CertificateRequest {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const subject = der(SEQ, attribute([0x55, 4, 6], PRINTABLE, 'LT'), attribute([0x55, 4, 10], UTF8, cut(company.name)), attribute([0x55, 4, 3], UTF8, cut(company.code)));
  const info = der(SEQ, der(0x02, Buffer.from([0])), subject, publicKey.export({ type: 'spki', format: 'der' }), der(0xa0));
  const request = der(SEQ, info, SHA256_RSA, der(0x03, Buffer.from([0]), sign('sha256', info, privateKey)));
  const lines = request.toString('base64').match(/.{1,64}/g)!.join('\n');
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), csr: `-----BEGIN CERTIFICATE REQUEST-----\n${lines}\n-----END CERTIFICATE REQUEST-----\n` };
}
