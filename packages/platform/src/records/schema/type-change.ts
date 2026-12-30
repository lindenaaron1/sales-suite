import { moneySign } from '../../money.js';
import type { FieldType } from '../../contracts.js';
import type { FieldModel } from '../model.js';
import { isNumber } from '../model.js';

export type TypeChange =
  | { readonly allowed: false; readonly reason: string }
  | { readonly allowed: true; readonly warn: boolean };

const TEXTS: readonly FieldType[] = ['string', 'textarea', 'email', 'phone', 'url'];
const LONG: readonly FieldType[] = ['longtextarea', 'richtext'];
const NUMBERS: readonly FieldType[] = ['currency', 'double', 'int', 'percent'];
const DATES: readonly FieldType[] = ['date', 'datetime'];

/** Changing the type of a field: what is possible, and when a warning says that data may be lost. */
export function typeChange(from: FieldType, to: FieldType): TypeChange {
  const no = (reason: string): TypeChange => ({ allowed: false, reason });
  if (from === to) return { allowed: true, warn: false };
  if (from === 'formula' || to === 'formula') return no("A formula field can't be changed into another type, and no field can be changed into a formula.");
  if (from === 'rollup' || to === 'rollup') return no("A roll-up summary field can't be changed into another type, and no field can be changed into one.");
  if (from === 'encryptedstring' || to === 'encryptedstring') return no("An encrypted text field can't be changed into another type, and no field can be changed into one.");
  if (from === 'location' || to === 'location') return no("A geolocation field can't be changed into another type, and no field can be changed into one.");
  if (from === 'reference' || to === 'reference') return no("A lookup can't be changed into another type, and no field can be changed into a lookup.");
  if (LONG.includes(from) && ![...TEXTS, ...LONG].includes(to)) return no('A long text area can only become text, a text area, an e-mail, a phone or a URL.');
  if (LONG.includes(to) && ![...TEXTS, ...LONG].includes(from)) return no('Only text fields can become a long text area.');
  if (to === 'autonumber' && from !== 'string') return no('Only a text field can become an auto number.');

  const warn = NUMBERS.includes(to) && !NUMBERS.includes(from)
    || DATES.includes(from) || DATES.includes(to) || from === 'time' || to === 'time'
    || from === 'boolean' || to === 'boolean' || from === 'multipicklist' || (to === 'multipicklist' && from !== 'picklist')
    || (from === 'autonumber' && to !== 'string') || (from === 'string' && to === 'picklist')
    || (LONG.includes(from) && !LONG.includes(to));
  return { allowed: true, warn };
}

export interface Conversion {
  /** The new value, from the old column. Never fails; blank when the old value cannot be kept. */
  readonly sql: string;
  /** True for a value that is lost or cut. */
  readonly lost: string;
  /** True for a value that keeps its words and loses what stands around them, such as bold text and the address of a link. */
  readonly formatting?: string;
}

/** How the stored values of a field become those of its new definition. Null when they stay as they are. */
export function conversion(from: FieldModel, to: FieldModel, column: string, timeZone: string): Conversion | null {
  // A day is a day where the person is: midnight there, and the day that their clock showed.
  const zone = `'${timeZone.replaceAll("'", "''")}'`;
  const text = from.type === 'boolean' ? `CASE WHEN ${column} THEN 'true' ELSE 'false' END`
    : isNumber(from) ? `trim_scale(${column})::text`
      : from.type === 'datetime' ? `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` : `${column}::text`;
  const filled = `${column} IS NOT NULL`;
  if (from.type !== to.type && (from.type === 'richtext' || to.type === 'richtext')) {
    const changed = to.type === 'richtext' ? asHtml(text) : withoutHtml(text);
    const picture = to.type === 'richtext' ? '' : ` OR ${text} ~* '<img'`;
    // A paragraph and a new line become a new line. Everything else that is marked is more than its words.
    const formatting = to.type === 'richtext' ? {} : { formatting: `regexp_replace(${text}, '</?(p|br|div)[[:space:]]*/?>', '', 'gi') ~ '<[^>]*>'` };
    return { sql: `left(${changed}, ${lengthOf(to)})`, lost: `(length(${changed}) > ${lengthOf(to)}${picture})`, ...formatting };
  }

  if (isNumber(to)) {
    const same = isNumber(from) && (from.scale ?? 0) <= (to.scale ?? 0) && (from.precision ?? 18) - (from.scale ?? 0) <= (to.precision ?? 18) - (to.scale ?? 0);
    if (same) return null;
    // As `readNumber` reads it: a comma stands only between groups of three digits, and the sign of the chosen currency counts as the dollar.
    const sign = moneySign().trim();
    const plain = `replace(replace(${text}, '${sign}\u00a0', '$'), '${sign}', '$')`;
    const twoSums = "'^[^0-9.,]*[1-9][0-9]{0,2}[.][0-9]{3}[^0-9.,]*$'";
    const amount = sign === '$' ? text : sign.includes('$') ? plain : `(CASE WHEN NOT (strpos(${text}, '${sign}') > 0 AND ${text} ~ ${twoSums}) THEN ${plain} END)`;
    const written = "'^[[:space:]]*(-?[[:space:]]*[$]?|[$][[:space:]]*-)[[:space:]]*(([1-9][0-9]{0,2}(,[0-9]{3}){1,9}|[0-9]{1,30})([.][0-9]{0,30})?|[.][0-9]{1,30})[[:space:]]*%?[[:space:]]*$'";
    const number = isNumber(from) ? column : `CASE WHEN ${amount} ~ ${written} THEN regexp_replace(${amount}, '[$,%[:space:]]', '', 'g')::numeric END`;
    const rounded = `round(${number}, ${to.scale ?? 0})`;
    const sql = `CASE WHEN abs(${rounded}) < 1e${(to.precision ?? 18) - (to.scale ?? 0)} THEN ${rounded} END`;
    return { sql, lost: `${filled} AND ((${sql}) IS NULL OR (${sql}) <> (${number}))` };
  }
  if (to.type === from.type && !isCut(from, to)) return null;
  switch (to.type) {
    case 'boolean': {
      const sql = `COALESCE(lower(btrim(${text})) IN ('true', '1', 'yes', 'y', 'checked'), false)`;
      return { sql, lost: `${filled} AND lower(btrim(${text})) NOT IN ('true', '1', 'yes', 'y', 'checked', 'false', '0', 'no', 'n', 'unchecked')` };
    }
    case 'date': {
      if (from.type === 'datetime') return { sql: `(${column} AT TIME ZONE ${zone})::date`, lost: filled };
      const sql = `CASE WHEN pg_input_is_valid(left(${text}, 10), 'date') AND ${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(${text}, 10)::date END`;
      return { sql, lost: `${filled} AND (${sql}) IS NULL` };
    }
    case 'datetime': {
      const midnight = `(CASE WHEN pg_input_is_valid(${text}, 'date') THEN ${text}::date::timestamp AT TIME ZONE ${zone} END)`;
      const sql = `CASE WHEN ${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN ${midnight} WHEN ${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' AND pg_input_is_valid(${text}, 'timestamptz') THEN ${text}::timestamptz END`;
      return { sql, lost: `${filled} AND (${sql}) IS NULL` };
    }
    case 'time': return { sql: 'NULL::time', lost: filled };
    default: {
      const limit = to.type === 'picklist' || to.type === 'autonumber' ? 255 : to.type === 'multipicklist' ? 4099 : lengthOf(to);
      return { sql: `left(${text}, ${limit})`, lost: `length(${text}) > ${limit}` };
    }
  }
}

/** Text as it is read, written for a field that keeps HTML: "3 < 5" stays "3 < 5", and a new line a new line. */
const asHtml = (text: string): string =>
  `regexp_replace(replace(replace(replace(${text}, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\\r?\\n', '<br>', 'g')`;

/** The letters that HTML may write as names, from 160 on in the order of Unicode, and the common ones after them. */
const LETTERS = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest '
  + 'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig '
  + 'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const CODES: Readonly<Record<string, number>> = {
  ...Object.fromEntries(LETTERS.map((name, i) => [name, 160 + i])), quot: 34, amp: 38, apos: 39, lt: 60, gt: 62,
  ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, bull: 8226, hellip: 8230, euro: 8364, trade: 8482,
};

/** Letters written as a name or a number, such as `&eacute;` and `&#8217;`, as the letters themselves; all in one go, so that `&amp;lt;` stays `&lt;`. */
function withLetters(text: string): string {
  const written = `'&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|${Object.keys(CODES).join('|')});'`;
  const code = `CASE WHEN m.hit[1] ~ '^#[xX]' THEN ('x' || lpad(substr(m.hit[1], 3), 8, '0'))::bit(32)::int WHEN m.hit[1] LIKE '#%' THEN substr(m.hit[1], 2)::int ELSE ('${JSON.stringify(CODES)}'::jsonb ->> m.hit[1])::int END`;
  return `(SELECT string_agg(p.piece || CASE WHEN m.hit IS NULL THEN '' WHEN c.code = 160 THEN ' ' WHEN c.code IN (9, 10, 13) OR c.code BETWEEN 32 AND 55295 OR c.code BETWEEN 57344 AND 1114111 THEN chr(c.code) ELSE '&' || m.hit[1] || ';' END, '' ORDER BY p.n)
    FROM regexp_split_to_table(${text}, ${written}) WITH ORDINALITY AS p (piece, n) LEFT JOIN regexp_matches(${text}, ${written}, 'g') WITH ORDINALITY AS m (hit, n) ON m.n = p.n CROSS JOIN LATERAL (SELECT ${code} AS code) c)`;
}

/** What a person reads of HTML: each paragraph and list item on its own line, without the marks. */
function withoutHtml(text: string): string {
  const lines = `regexp_replace(regexp_replace(${text}, '<br[^>]*>|</(p|div|li|tr|h[1-6])>', E'\\n', 'gi'), '<[^>]*>', '', 'g')`;
  return `btrim(${withLetters(lines)}, E' \\n')`;
}

export function lengthOf(field: FieldModel): number {
  const usual: Partial<Record<FieldType, number>> = { phone: 40, email: 80, longtextarea: 32_768, richtext: 32_768 };
  return field.length ?? usual[field.type] ?? 255;
}

function isCut(from: FieldModel, to: FieldModel): boolean {
  return [...TEXTS, ...LONG].includes(to.type) && lengthOf(to) < lengthOf(from);
}
