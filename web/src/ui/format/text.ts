import { phoneParts } from './phones';

/** A ten-digit number as "(555) 555-0142", also with a leading 1 or +1. Anything else is shown as it was typed. */
export function formatPhone(value: string | null | undefined): string {
  const raw = (value ?? '').trim();
  if (/[a-z]/i.test(raw)) return raw;
  const digits = raw.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (ten.length !== 10 || (raw.startsWith('+') && !raw.startsWith('+1'))) return raw;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/** The address a tel: link needs, for US numbers only. The comma makes the phone wait before it dials the extension. */
export function telHref(value: string | null | undefined): string | null {
  const phone = phoneParts(value);
  return phone && `tel:+1${phone.digits}${phone.extension ? `,${phone.extension}` : ''}`;
}

export interface Address {
  readonly street?: string | null;
  readonly city?: string | null;
  readonly state?: string | null;
  readonly postalCode?: string | null;
  readonly country?: string | null;
}

/** United States order: street line(s); "City, State ZIP"; country. Empty parts leave no gaps. */
export function addressLines(a: Address | null | undefined): string[] {
  if (!a) return [];
  const has = (v: string | null | undefined): string => (v ?? '').trim();
  const place = [has(a.city), [has(a.state), has(a.postalCode)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [...has(a.street).split(/\r?\n/).map((s) => s.trim()), place, has(a.country)].filter(Boolean);
}
export const formatAddress = (a: Address | null | undefined): string => addressLines(a).join(', ');

export function mapHref(a: Address | null | undefined): string | null {
  const text = formatAddress(a);
  return text ? `https://maps.google.com/?q=${encodeURIComponent(text)}` : null;
}

/** Stored as "A;B", shown as "A; B". */
export const splitMulti = (value: string | null | undefined): string[] => (value ?? '').split(';').map((s) => s.trim()).filter(Boolean);
export const joinMulti = (values: readonly string[]): string => values.join(';');
export function formatMulti(value: string | null | undefined, labels?: ReadonlyMap<string, string>): string {
  return splitMulti(value).map((v) => labels?.get(v) ?? v).join('; ');
}

/** "https://" is added when the person left it out. Only web links open. */
export function webHref(value: string | null | undefined): string | null {
  const t = (value ?? '').trim();
  if (t === '') return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(full);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

export const isEmail = (value: string): boolean => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/.test(value.trim());

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts.at(-1)![0]! : '')).toUpperCase();
}

/** A label inside a sentence: "Leads" becomes "leads", while words with capitals of their own ("CRM", "PDF") stay. */
export const inSentence = (label: string): string => label.replace(/(?<![\p{L}\p{N}])\p{Lu}(?:\p{Ll}+|(?=-\p{Ll}))(?![\p{L}\p{N}])/gu, (word) => word.toLowerCase());

const DAY = 86_400_000;
/** "a few seconds ago", "3 minutes ago", "2 days ago": the "Updated ..." text of a list. */
export function timeAgo(then: number, now: number = Date.now()): string {
  const ms = Math.max(0, now - then);
  const say = (n: number, unit: string): string => (n === 1 ? `${unit === 'hour' ? 'an' : 'a'} ${unit} ago` : `${n} ${unit}s ago`);
  if (ms < 45_000) return 'a few seconds ago';
  if (ms < 45 * 60_000) return say(Math.max(1, Math.round(ms / 60_000)), 'minute');
  if (ms < 22 * 3_600_000) return say(Math.max(1, Math.round(ms / 3_600_000)), 'hour');
  return say(Math.max(1, Math.round(ms / DAY)), 'day');
}
