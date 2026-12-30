// Numbers as record pages and lists show them (United States).
import { isTwoSums, numberHint } from '../../../../packages/platform/src/numbers';

export type Numeric = number | string | null | undefined;

const toNumber = (v: Numeric): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Half away from zero; plain toFixed would show 1.005 as 1.00. */
export function roundTo(n: number, scale: number): number {
  // Very large and very small numbers are written with an exponent of their own.
  const shift = (value: number, by: number): number => {
    const [digits, exponent = '0'] = String(value).split('e');
    return Number(`${digits}e${Number(exponent) + by}`);
  };
  const shifted = shift(Math.abs(n), scale);
  if (!Number.isFinite(shifted)) return n;
  const r = shift(Math.round(shifted), -scale);
  return n < 0 && r !== 0 ? -r : r;
}

const grouped = (n: number, min: number, max: number): string =>
  roundTo(n, max).toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });

/** 1234.5 with scale 2: "1,234.50". Without a scale: as many decimals as the number has, up to 6. */
export function formatNumber(value: Numeric, scale?: number): string {
  const n = toNumber(value);
  return n === null ? '' : grouped(n, scale ?? 0, scale ?? 6);
}

/** The sign in front of a sum: "$", "€". One of letters stands apart from the number: "CHF 5.00". */
export function currencySign(currency = 'USD'): string {
  const sign = new Intl.NumberFormat('en-US', { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? '$';
  return /[A-Za-z]$/.test(sign) ? `${sign}\u00a0` : sign;
}
/** 2, or 0 for a currency without cents such as the yen. */
const cents = (currency: string): number => new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** "$1,234.50"; negative "-$1,234.50". A currency without cents gets none, unless the sum has some. */
export function formatCurrency(value: Numeric, scale = 2, currency = 'USD'): string {
  const n = toNumber(value);
  if (n === null) return '';
  const rounded = roundTo(n, scale);
  const places = Number.isInteger(rounded) && cents(currency) === 0 ? 0 : scale;
  return `${rounded < 0 ? '-' : ''}${currencySign(currency)}${grouped(Math.abs(n), places, places)}`;
}

/** 0.85 means 0.85%, not a fraction. */
export function formatPercent(value: Numeric, scale = 2): string {
  const n = toNumber(value);
  return n === null ? '' : `${grouped(n, scale, scale)}%`;
}

const UNITS: ReadonlyArray<readonly [number, string]> = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];

/** Charts and metrics: 1,234,567 becomes "1.2M" (display units "Shortened Number"). */
export function formatShort(value: Numeric, prefix = ''): string {
  const n = toNumber(value);
  if (n === null) return '';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  // 999,950 and up would read "1000K": the next unit starts there.
  for (const [size, letter] of UNITS) if (abs / size >= 0.99995) return `${sign}${prefix}${grouped(abs / size, 0, 1)}${letter}`;
  return `${sign}${prefix}${grouped(abs, 0, 2)}`;
}

export type NumberKind = 'number' | 'currency' | 'percent';
const literal = (text: string): string => text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a person typed in a number, currency or percent box. Accepts "$1,234.5", "(20)" and the shortcuts
 * k, m and b ("1.5m"). A comma stands only between groups of three digits, the first of which doesn't start
 * with 0, so "1,5" and "0,500" are no numbers. Nor is "€1.200", which can mean two sums.
 * undefined: not a number. null: empty.
 */
export function parseNumber(text: string, kind: NumberKind = 'number', currency = 'USD'): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (isTwoSums(t)) return undefined;
  const sign = kind === 'percent' ? '' : `(?:\\$|${literal(currencySign(currency))})?`;
  const m = new RegExp(`^(\\()?\\s*([-+])?\\s*${sign}\\s*([-+])?((?:[1-9]\\d{0,2}(?:,\\d{3})+|\\d+)?(?:\\.\\d*)?)\\s*([kmb])?\\s*${kind === 'percent' ? '%?' : ''}\\s*(\\))?$`, 'i').exec(t);
  if (!m || !m[4] || !/\d/.test(m[4]) || Boolean(m[1]) !== Boolean(m[6])) return undefined;
  const base = Number(m[4].replace(/,/g, ''));
  const times = { k: 1e3, m: 1e6, b: 1e9 }[(m[5] ?? '').toLowerCase()] ?? 1;
  const negative = m[1] !== undefined || m[2] === '-' || m[3] === '-';
  const n = roundTo(base * times, 10);
  return negative && n !== 0 ? -n : n;
}

/** Why the text in a number box can't be its value; null when it can. `scale`: the most decimal places the field holds, or null for any number of them. */
export function numberProblem(text: string, kind: NumberKind = 'number', scale: number | null = null, currency = 'USD'): string | null {
  const n = parseNumber(text, kind, currency);
  if (n === null) return null;
  if (n === undefined) {
    if (kind !== 'percent' && /^[^%]*\d\s*%$/.test(text.trim())) return kind === 'currency' ? 'Enter an amount, not a percentage.' : 'Enter a number without a percent sign.';
    return numberHint(text, { percent: kind === 'percent' }) ?? 'Enter a valid value.';
  }
  if (scale === null || roundTo(n, scale) === n) return null;
  return scale === 0 ? 'This field holds whole numbers only.' : `This field holds ${scale} decimal ${scale === 1 ? 'place' : 'places'}.`;
}
