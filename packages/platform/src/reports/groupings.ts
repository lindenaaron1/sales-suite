import type { FieldValue } from '../contracts.js';
import { valueType } from '../records/model.js';
import { addDays } from '../records/query/dates.js';
import { wordOrder } from '../db/names.js';
import { sortSql } from '../records/query/select.js';
import type { Granularity } from './body.js';
import { isDate, type ReportField } from './fields.js';
import { BLANK_GROUP, formatDay, formatValue, MONTHS } from './format.js';
import type { Measure } from './measures.js';
import type { RowSource } from './rows.js';

export interface Grouping {
  readonly field: ReportField;
  /** Set for every date and date/time. */
  readonly granularity: Granularity | null;
  readonly descending: boolean;
  /** Orders the groups by a summary instead of by their own value. */
  readonly sortBy: Measure | null;
}

export interface GroupingSql {
  readonly key: string;
  readonly sort: string;
  /** For lookups the name to show for the id, for text the text itself. */
  readonly name: string | null;
  /** One group may be spelled in several ways ("Call", "call"); it shows the most frequent one. */
  readonly spelled?: true;
}

const NOT_WORDS: ReadonlySet<string> = new Set(['id', 'reference', 'boolean', 'currency', 'double', 'int', 'percent', 'date', 'datetime', 'time', 'location', 'picklist', 'multipicklist', 'encryptedstring']);
/** Text that people write themselves: as in filters, small and capital letters are the same. */
export const isWords = (type: string): boolean => !NOT_WORDS.has(type);

export function groupingSql(source: RowSource, { field, granularity }: Grouping): GroupingSql {
  const operand = source.operand(field);
  const type = valueType(field.def);
  if (granularity && isDate(field.def)) {
    const local = type === 'datetime' ? `(${operand.sql} AT TIME ZONE ${source.params.add(source.timeZone)}::text)` : `(${operand.sql})::timestamp`;
    const key = dateSql(local, granularity);
    return { key, sort: key, name: null };
  }
  const name = source.nameOf(field);
  if (name) return { key: operand.sql, sort: wordOrder(name), name };
  if (type === 'boolean') return { key: `COALESCE(${operand.sql}, false)`, sort: `COALESCE(${operand.sql}, false)::int`, name: null };
  if (isWords(type)) {
    const words = `NULLIF(${operand.sql}, '')`;
    return { key: wordOrder(words), sort: wordOrder(words), name: words, spelled: true };
  }
  const isText = !['currency', 'double', 'int', 'percent', 'time'].includes(type);
  return { key: isText ? `NULLIF(${operand.sql}, '')` : operand.sql, sort: sortSql(operand), name: null };
}

function dateSql(at: string, granularity: Granularity): string {
  switch (granularity) {
    case 'Day': return `${at}::date`;
    // Weeks start on Sunday; PostgreSQL's start on Monday.
    case 'Week': return `(date_trunc('week', ${at} + interval '1 day') - interval '1 day')::date`;
    case 'Month': return `date_trunc('month', ${at})::date`;
    // The fiscal year is the calendar year.
    case 'Quarter': case 'FiscalQuarter': return `date_trunc('quarter', ${at})::date`;
    case 'Year': case 'FiscalYear': return `date_trunc('year', ${at})::date`;
    case 'MonthInYear': return `extract(month FROM ${at})::int`;
    case 'DayInMonth': return `extract(day FROM ${at})::int`;
  }
}

export function groupLabel({ field, granularity }: Grouping, value: FieldValue, name: string | null, timeZone: string): string {
  if (value === null || value === '') return BLANK_GROUP;
  if (!granularity && name !== null && isWords(valueType(field.def))) return formatValue(name, field.def, timeZone) || BLANK_GROUP;
  if (!granularity) return name ?? (formatValue(value, field.def, timeZone) || BLANK_GROUP);
  const day = String(value);
  switch (granularity) {
    case 'Day': return formatDay(day);
    case 'Week': return `${formatDay(day)} - ${formatDay(addDays(day, 6))}`;
    case 'Month': return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
    case 'Quarter': return `Q${Math.ceil(Number(day.slice(5, 7)) / 3)} CY${day.slice(0, 4)}`;
    case 'FiscalQuarter': return `Q${Math.ceil(Number(day.slice(5, 7)) / 3)} FY${day.slice(0, 4)}`;
    case 'Year': return `CY${day.slice(0, 4)}`;
    case 'FiscalYear': return `FY${day.slice(0, 4)}`;
    case 'MonthInYear': return MONTHS[Number(value) - 1]!;
    case 'DayInMonth': return day;
  }
}
