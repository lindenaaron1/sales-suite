import type { FieldDef, RecordValues } from '../../contracts.js';
import { isNoValue, phoneCell, phoneE164Cell, stateCell, withoutPointZero } from '../../cells/index.js';
import { moneySign } from '../../money.js';
import { isTwoSums, LONGEST_NUMBER, readNumber } from '../../numbers.js';
import { undefused } from '../write/csv.js';

const STATE = /^(Billing|Shipping|Mailing|Other)?State$/;
const COUNTRY = /^(Billing|Shipping|Mailing|Other)?Country$/;
const POSTAL_CODE = /^(Billing|Shipping|Mailing|Other)?PostalCode$/;

/**
 * One cell in the form its field keeps: states and countries by their full names, phones
 * as (555) 555-0100, whatever a spreadsheet made of them. What it doesn't recognise it leaves alone.
 */
export function tidyCell(field: FieldDef, cell: string, dayFirst = false): string {
  const text = undefused(cell.trim()).trim();
  if (text === '') return '';
  if (STATE.test(field.name)) return stateCell(text) ?? text;
  if (COUNTRY.test(field.name)) return tidyCountry(text);
  if (POSTAL_CODE.test(field.name)) return withoutPointZero(text);
  const rule = ruleOf(field);
  if (rule) return isNoValue(text) ? '' : rule(text) ?? text;
  switch (field.type) {
    case 'boolean': return tidyCheckbox(text);
    case 'currency': case 'double': case 'int': case 'percent': return tidyNumber(text, field.type === 'percent');
    case 'date': case 'datetime': return withCentury(monthFirst(text, dayFirst));
    default: return text;
  }
}

/** The cells of a row by field name. A postal code also depends on the country and state beside it. */
export function tidyRow(fields: readonly { readonly index: number; readonly field: FieldDef; readonly dayFirst?: boolean }[], cells: readonly string[]): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const { index, field, dayFirst } of fields) texts[field.name] = tidyCell(field, cells[index] ?? '', dayFirst);
  return { ...texts, ...fullZipCodes(texts, texts) };
}

/**
 * The postal codes among `values` that lack the zero ZIP codes of New England and New Jersey start with: a spreadsheet
 * drops it. Only for an address in the United States, by the country and state of `address`; four digits may be a whole
 * postal code elsewhere, so an address that names neither stays as it is.
 */
export function fullZipCodes(values: RecordValues, address: RecordValues): Record<string, string> {
  const full: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    if (!POSTAL_CODE.test(name) || typeof value !== 'string' || !/^\d{4}(-\d{4})?$/.test(value)) continue;
    const beside = (part: string): string => String(address[name.replace(/PostalCode$/, part)] ?? '').trim();
    const country = tidyCountry(beside('Country'));
    if (country === 'United States' || (country === '' && stateCell(beside('State')) !== null)) full[name] = `0${value}`;
  }
  return full;
}

function ruleOf({ name, type }: FieldDef): ((text: string) => string | null) | null {
  if (/E164/i.test(name)) return phoneE164Cell;
  return type === 'phone' ? phoneCell : null;
}

const countries = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

function tidyCountry(text: string): string {
  const code = text.toUpperCase().replaceAll('.', '');
  if (code === 'USA' || code === 'UNITED STATES OF AMERICA') return 'United States';
  return /^[A-Z]{2}$/.test(code) ? countries.of(code) ?? text : text;
}

function tidyCheckbox(text: string): string {
  if (/^(1\.0+|x|t)$/i.test(text)) return 'true';
  return /^(0\.0+|f)$/i.test(text) ? 'false' : text;
}

/** Accounting formats: brackets for a negative amount, a space after the dollar sign, and "$-" for zero. */
function tidyNumber(text: string, percent: boolean): string {
  if (text.length > LONGEST_NUMBER || isTwoSums(text)) return text;
  // The sign of any currency counts as the dollar does.
  const sum = text.replace(moneySign().trim(), () => '$').replace(/\p{Sc}/u, () => '$');
  if (/^\$\s*-$/.test(sum)) return '0';
  const [, sign, sign2, open, digits, percentSign, close] = /^(-?)\s*(?:\$\s*)?(?:(-)\s*)?(?:(\()\s*)?(?:\$\s*)?([\d,]+(?:\.\d+)?|\.\d+)\s*(?:(%)\s*)?(\)?)$/.exec(sum) ?? [];
  if (!digits || !!open !== !!close || (sign && sign2) || (percentSign && !percent) || readNumber(digits) === null) return text;
  return `${sign || sign2 || open ? '-' : ''}${digits}`;
}

/** Dates with points (25.4.2026) always have the day first; those with slashes where the column does. 2026/4/25 has the year first. */
function monthFirst(text: string, dayFirst: boolean): string {
  const year = text.replace(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?!\d)/, '$1-$2-$3');
  if (year !== text) return year;
  return text.replace(/^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d.])/, (whole, day: string, sign: string, month: string, y: string) => (dayFirst || sign === '.' ? `${month}/${day}/${y}` : whole));
}

/** The rule for a year of two digits: 60 to 99 are 1960 to 1999, 00 to 59 are 2000 to 2059. */
function withCentury(text: string): string {
  return text.replace(/^(\d{1,2}[/-]\d{1,2}[/-])(\d{2})(?!\d)/, (_, start: string, year: string) => `${start}${Number(year) >= 60 ? '19' : '20'}${year}`);
}
