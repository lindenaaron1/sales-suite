import { isNoValue, withoutPointZero } from './numbers.js';

export interface PhoneParts {
  /** Ten digits, without the country code. */
  readonly digits: string;
  readonly extension: string | null;
}

const WRITTEN = /^(?:\+?1[\s./-]*)?\(?([2-9]\d{2})\)?[\s./-]*(\d{3})[\s./-]*(\d{4})(?:\s*(?:,|;|#|x|ext\.?|extension)\s*(\d{1,10}))?$/i;
/** Some files also run the extension on: `+155555501001304`. */
const RUN_ON = /^\+1([2-9]\d{9})(\d{1,6})$/;

/** `+447700900123`: a stored phone with the code of another country. It is never dialed and never read as a US number. */
export function isForeignPhone(phone: string | null | undefined): boolean {
  return /^\+(?!1)/.test((phone ?? '').trim());
}

/** The parts of a US phone; null for a blank cell, a foreign number and anything else. */
export function phoneParts(cell: string | null | undefined): PhoneParts | null {
  // Spreadsheets keep an apostrophe before a text that starts with "+".
  const text = withoutPointZero((cell ?? '').trim().replace(/^'/, ''));
  if (isNoValue(text)) return null;
  const [, area, exchange, line, extension] = WRITTEN.exec(text) ?? [];
  if (area) return { digits: `${area}${exchange}${line}`, extension: extension ?? null };
  const [, digits, runOn] = RUN_ON.exec(text) ?? [];
  return digits ? { digits, extension: runOn ?? null } : null;
}

/** `(555) 555-0100`, or `(555) 555-0100 ext. 1304`. */
export function phoneCell(cell: string | null | undefined): string | null {
  const phone = phoneParts(cell);
  if (!phone) return null;
  const { digits, extension } = phone;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}${extension ? ` ext. ${extension}` : ''}`;
}

/** `+15555550100`; null for a number with an extension, which can't be written this way. */
export function phoneE164Cell(cell: string | null | undefined): string | null {
  const phone = phoneParts(cell);
  return phone && phone.extension === null ? `+1${phone.digits}` : null;
}
