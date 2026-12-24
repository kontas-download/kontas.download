import crypto from 'node:crypto';

// Time-based one-time passwords (RFC 6238) with the parameters every authenticator app supports: SHA-1, 6 digits, 30 seconds.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;

export function base32(bytes: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(value >>> bits) & 31]; value &= (1 << bits) - 1; }
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}
export function fromBase32(text: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const char of text) {
    const at = ALPHABET.indexOf(char);
    if (at < 0) throw new Error('Invalid base32');
    value = (value << 5) | at; bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); value &= (1 << bits) - 1; }
  }
  return Buffer.from(out);
}
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The time step the code belongs to, or null. One step either way allows for a slightly wrong phone clock; steps up to `after` were already used. */
export function matchStep(secret: string, code: string, now: number, after = 0): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  let found: number | null = null;
  for (const step of [current - 1, current, current + 1]) if (step > after && crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) found = step;
  return found;
}
