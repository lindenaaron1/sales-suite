import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { FieldModel } from './model.js';

/** Text (Encrypted) fields: AES-256-GCM with the caller's key; the database never holds the plain text. */
export class FieldCipher {
  constructor(private readonly key: Buffer | null) {
    if (key && key.length !== 32) throw new Error('The key for encrypted fields must be 32 bytes.');
  }

  #need(): Buffer {
    if (!this.key) throw new Error('This server has no key for encrypted fields.');
    return this.key;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#need(), iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
  }

  decrypt(stored: string): string {
    const bytes = Buffer.from(stored.slice(3), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.#need(), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }
}

/** The mask types: everything hidden, or only the last four characters shown. */
export function masked(field: FieldModel, plain: string): string {
  const { type, character } = field.mask ?? { type: 'all', character: '*' };
  const hide = (text: string): string => text.replace(/[A-Za-z0-9]/g, character);
  if (type === 'all') return character.repeat(plain.length);
  if (type === 'ssn') return `${character.repeat(3)}-${character.repeat(2)}-${plain.replace(/\D/g, '').slice(-4)}`;
  if (type === 'creditCard') return `${`${character.repeat(4)}-`.repeat(3)}${plain.slice(-4)}`;
  if (type === 'sin') return `${character.repeat(3)}-${character.repeat(3)}-${plain.replace(/\D/g, '').slice(-3)}`;
  if (type === 'nino') return character.repeat(9);
  return hide(plain.slice(0, -4)) + plain.slice(-4);
}
