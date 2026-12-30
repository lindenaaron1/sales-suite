import { createHmac } from 'node:crypto';

/** How long an authenticator app shows a code, in milliseconds. */
export const STEP = 30_000;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function bytesOf(secret: string): Buffer {
  const bits = [...secret.toUpperCase().replace(/[^A-Z2-7]/g, '')].map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** What an authenticator app shows at a time: RFC 6238 with 30 seconds, six figures and SHA-1, as those apps use it. */
export function codeAt(secret: string, at: number): string {
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(at / STEP)));
  const mac = createHmac('sha1', bytesOf(secret)).update(count).digest();
  const from = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(from) & 0x7f_ff_ff_ff) % 1_000_000).padStart(6, '0');
}

/** Every text inside a text that could be the token of an invitation: behind a `#` or a `token=`, a word of its own, or packed in one of its words. */
export function tokensIn(text: string): readonly string[] {
  const words = text.split(/[\s"'<>]+/).filter((word) => word !== '');
  const behind = words.flatMap((word) => [...word.matchAll(/(?:#(?:token=)?|[?&]token=)([^&#\s]+)/g)].map((m) => decodeURIComponent(m[1]!)));
  const joined = words.filter((word) => /^[\w+/=-]+$/.test(word));
  const packed = [...joined, joined.slice(1).join('')].flatMap((word) => {
    const inside = Buffer.from(word.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return [...inside.matchAll(/"([\w.~+/=-]{16,200})"/g)].map((m) => m[1]!);
  });
  return [...new Set([...behind, ...packed, ...joined.filter((word) => word.length >= 16)])];
}
