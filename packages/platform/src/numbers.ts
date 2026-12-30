/** Numbers as people and spreadsheets write them. No database, so the screens use it too. */
import { moneySign } from './money.js';

/** A comma stands only between groups of three digits, and the first group doesn't start with 0. */
const NUMBER = /^([-+]?)\s*(?:\$\s*)?(?:([-+])\s*)?((?:[1-9]\d{0,2}(?:,\d{3})+|\d+)?(?:\.\d*)?)(e[-+]?\d+)?\s*(%?)$/i;

/** No number is written longer. A longer text is refused before any pattern looks at it. */
export const LONGEST_NUMBER = 200;

/** The sign of any currency, also with its country (`CA$`) or as the letters of one that can be chosen. */
const ANY_SIGN = /[A-Z]{0,3}\p{Sc}|\b(?:USD|EUR|GBP|CAD|AUD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|ILS|INR|JPY|CNY|KRW|SGD|HKD|MXN|BRL|ZAR)(?![A-Za-z])/u;

export interface NumberOptions {
  /** A percent sign may follow. It changes nothing: "5%" is 5. */
  readonly percent?: boolean;
}

/**
 * Whether an amount can mean two sums: "€1.200" is 1200 to most people who write a €, and 1.2 to a program. The dollar
 * always has a point for decimals.
 */
export function isTwoSums(text: string): boolean {
  const sign = ANY_SIGN.exec(text)?.[0];
  return sign !== undefined && !/\$|USD/.test(sign) && /^[^\d.,]*[1-9]\d{0,2}\.\d{3}[^\d.,]*$/.test(text);
}

/**
 * The one way a written number is read: "1234.5", "$1,234.50", "-5", and with the sign of the currency chosen in Settings,
 * as the program writes it: "€1,234.50". Null for everything else. "1,5" is no number: with the comma left out it would be
 * ten times as much.
 */
export function readNumber(text: string, { percent = false }: NumberOptions = {}): number | null {
  if (text.trim().length > LONGEST_NUMBER || isTwoSums(text)) return null;
  const [, before = '', after = '', digits = '', exponent = '', percentSign] = NUMBER.exec(text.replace(moneySign().trim(), () => '$').trim()) ?? [];
  if (!/\d/.test(digits) || (before && after) || (percentSign && !percent)) return null;
  const number = Number(`${digits.replaceAll(',', '')}${exponent}`);
  if (!Number.isFinite(number)) return null;
  return `${before}${after}` === '-' && number !== 0 ? -number : number;
}

/** What to change in a text that was meant as a number, in words for the person who wrote it. Null when it is none at all. */
export function numberHint(text: string, options: NumberOptions = {}): string | null {
  if (text.trim().length > LONGEST_NUMBER || readNumber(text, options) !== null) return null;
  if (readNumber(text, { percent: true }) !== null) return 'Write the number without a percent sign';
  const [, open, minus, digits, close] = /^(\()?([-+]?)(\d[\d.,'’\s]*?)%?(\))?$/.exec(text.replace(ANY_SIGN, '').trim().replace(/^([-+(]*)\s+/, '$1').replace(/\s+([%)]*)$/, '$1')) ?? [];
  if (digits === undefined || Boolean(open) !== Boolean(close)) return null;
  const exact = (number: string): string => `${open || minus === '-' ? '-' : ''}${number}`;
  if (isTwoSums(text)) {
    const [whole, places] = digits.split('.') as [string, string];
    return `This can mean ${exact(`${whole}${places}`)} or ${exact(String(Number(digits)))}. Write only the number you mean`;
  }
  // The number is written as it should be, and only a sign or brackets are too many.
  if (/^(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(digits)) return `Write only the number: ${exact(digits.replaceAll(',', ''))}`;
  // "1,5", "1.234,50" and "1 234,50" are how other countries write numbers.
  if (/^(?:(?:0|[1-9]\d*)|[1-9]\d{0,2}(?:([.'’\s])\d{3})(?:\1\d{3})*),\d+$/.test(digits)) return `Use a point for decimals, for example ${exact(digits.replace(/[.'’\s]/g, '').replace(',', '.'))}`;
  if (/^[1-9]\d{0,2}(?:(?:['’\s]\d{3})+(?:\.\d+)?|(?:\.\d{3}){2,})$/.test(digits)) {
    const isGrouped = /['’\s]/.test(digits);
    return `Write only the number: ${exact(isGrouped ? digits.replace(/['’\s]/g, '') : digits.replaceAll('.', ''))}`;
  }
  return digits.includes(',') ? 'Use a point for decimals, for example 1.5' : null;
}
