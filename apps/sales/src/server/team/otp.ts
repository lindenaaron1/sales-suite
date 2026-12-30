import { createHash, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';

/** The one setting that every authenticator app knows: SHA-1, six figures, 30 seconds. */
const PERIOD = 30;
const DIGITS = 6;
/** This step, one before and one after: a phone may be half a minute off. */
const WINDOW = 1;
/** At set-up only: how far off a phone's clock may be to be told so. */
const LOOK_AROUND = 20;

const appOf = (secret: string, loginName = '', team = ''): TOTP =>
  new TOTP({ issuer: team ? `Sales Suite (${team})` : 'Sales Suite', label: loginName, algorithm: 'SHA1', digits: DIGITS, period: PERIOD, secret: Secret.fromBase32(secret) });

/** 160 random bits, as 32 letters and figures. */
export const newSecret = (): string => new Secret({ size: 20 }).base32;

/** What the page draws as a picture for the phone. The team's name is in it, so two teams don't look the same there. */
export const addressFor = (secret: string, loginName: string, team: string): string => appOf(secret, loginName, team.replace(/[:()]/g, ' ').trim().slice(0, 40)).toString();

/** What somebody typed as a code, without the spaces and dashes people put in. */
export const tidyCode = (typed: string): string => typed.replace(/[\s-]/g, '');
export const looksLikeAppCode = (typed: string): boolean => /^\d{6}$/.test(tidyCode(typed));

/**
 * The step that a code of the app belongs to, or null when it is not right now. The caller keeps the step: a code counts once, and
 * no earlier one after it. The time comes from the program's clock, never from the computer's directly.
 */
export function stepOfCode(secret: string, typed: string, now: Date): number | null {
  const token = tidyCode(typed);
  if (!/^\d{6}$/.test(token)) return null;
  const app = appOf(secret);
  const delta = app.validate({ token, timestamp: now.getTime(), window: WINDOW });
  return delta === null ? null : app.counter({ timestamp: now.getTime() }) + delta;
}

/** At set-up: by about how many minutes the phone's clock differs, when the code fits a time up to ten minutes away. Null: it fits none. */
export function minutesOff(secret: string, typed: string, now: Date): number | null {
  const token = tidyCode(typed);
  if (!/^\d{6}$/.test(token)) return null;
  const delta = appOf(secret).validate({ token, timestamp: now.getTime(), window: LOOK_AROUND });
  return delta === null || Math.abs(delta) <= WINDOW ? null : Math.max(1, Math.round(Math.abs(delta) * PERIOD / 60));
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODES = 10;

/** 24 letters and figures from 15 random bytes: 120 bits, so a plain SHA-256 is enough to keep them. Shown in four groups. */
export function randomCode(): string {
  const bits = [...randomBytes(15)].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  const letters = (bits.match(/.{5}/g) ?? []).map((five) => LETTERS[Number.parseInt(five, 2)]!).join('');
  return (letters.match(/.{6}/g) ?? []).join('-');
}

/** What is kept of a typed code: small letters, spaces and dashes make no difference. Null: it can't be one. */
export function codeHash(typed: string): string | null {
  const plain = tidyCode(typed).toUpperCase();
  return /^[A-Z2-9]{24}$/.test(plain) ? createHash('sha256').update(`code:${plain}`).digest('hex') : null;
}

export function newRecoveryCodes(): { readonly codes: readonly string[]; readonly hashes: readonly string[] } {
  const codes = Array.from({ length: RECOVERY_CODES }, randomCode);
  return { codes, hashes: codes.map((code) => codeHash(code)!) };
}
