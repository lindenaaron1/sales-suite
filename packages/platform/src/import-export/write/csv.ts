import type { FieldValue } from '../../contracts.js';
import { dayText, momentText, type ExportColumn, type ExportTable } from './cells.js';

export interface CsvOptions {
  /** The person's time zone: dates are written as a person here writes them. Without it, as ISO text in UTC. */
  readonly timeZone?: string;
}

/** Without this mark Excel takes the file for Windows-1252 and spoils every accent. */
const BYTE_ORDER_MARK = '\ufeff';

export async function* csvTexts({ columns, rows }: Omit<ExportTable, 'name'>, options: CsvOptions = {}): AsyncGenerator<string> {
  yield BYTE_ORDER_MARK + csvLine(columns.map((c) => defused(c.label)));
  for await (const { cells } of rows) yield csvLine(columns.map((column, i) => valueText(column, cells[i] ?? null, options)));
}

function valueText({ type }: ExportColumn, value: FieldValue, { timeZone }: CsvOptions): string {
  if (value === null) return '';
  // By the value and not by the column: a column of numbers can hold a text, such as a heading of a report.
  if (typeof value !== 'string') return String(value);
  if (type === 'date' && timeZone) return defused(dayText(value));
  if (type === 'datetime' && timeZone) return defused(momentText(value, timeZone));
  return defused(value);
}

const csvLine = (texts: readonly string[]): string => `${texts.map(quote).join(',')}\r\n`;

/**
 * Excel runs a cell that starts with one of these as a formula, whoever typed it into a record. An apostrophe in front
 * makes it text; the import takes it off again. A plain number such as +15555550100 can do nothing.
 */
export function defused(text: string): string {
  return /^[=+\-@\t\r]/.test(text) && !/^[+-]?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
}

export function undefused(text: string): string {
  return /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text;
}

function quote(text: string): string {
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
