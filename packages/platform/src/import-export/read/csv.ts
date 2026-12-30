import { Readable, pipeline } from 'node:stream';
import { parse } from 'csv-parse';
import { DataError } from '../errors.js';
import type { SheetRow } from './table.js';
import { decodeText } from './zip.js';

export type Encoding = 'utf-8' | 'windows-1252' | 'utf-16le' | 'utf-16be';
export type Separator = ',' | '\t' | ';' | '|';

/** A quote that is never closed would otherwise take the rest of the file for one cell. */
const MAX_ROW = 2_000_000;

/**
 * Excel's plain "CSV" is Windows-1252, its "CSV UTF-8" starts with a mark, and other programs write UTF-8 without one:
 * what is not UTF-8 is taken for Windows-1252 (which has all of ISO-8859-1's letters). A mark settles it, and so do more
 * good letters than wrong bytes: one byte that some program broke must not spoil every accent of the file.
 */
export async function detectEncoding(content: AsyncIterable<Uint8Array>): Promise<Encoding> {
  let first = true;
  let [letters, wrong, missing] = [0, 0, 0];
  for await (const piece of content) {
    if (first && piece[0] === 0xff && piece[1] === 0xfe) return 'utf-16le';
    if (first && piece[0] === 0xfe && piece[1] === 0xff) return 'utf-16be';
    if (first && piece[0] === 0xef && piece[1] === 0xbb && piece[2] === 0xbf) return 'utf-8';
    first = false;
    for (const byte of piece) {
      if (missing > 0) {
        if (byte >= 0x80 && byte < 0xc0) {
          missing -= 1;
          if (missing === 0) letters += 1;
          continue;
        }
        wrong += 1;
        missing = 0;
      }
      if (byte < 0x80) continue;
      if (byte >= 0xc2 && byte < 0xf5) missing = byte < 0xe0 ? 1 : byte < 0xf0 ? 2 : 3;
      else wrong += 1;
    }
  }
  if (missing > 0) wrong += 1;
  return wrong === 0 || letters > wrong ? 'utf-8' : 'windows-1252';
}

/** Excel's own first line that names the separator: `sep=;`. It is no row of the table. */
const NAMED_SEPARATOR = /^"?sep=([,;\t|])"?[\r\n]/i;

type Counts = Record<Separator, number>;
const mostOf = (counts: Counts): Separator => (Object.keys(counts) as Separator[]).reduce((best, s) => (counts[s] > counts[best] ? s : best), ',');
const LINES_LOOKED_AT = 20;

/** How often each separator stands in the first lines that have one, outside quotes. */
function countLines(start: string): Counts[] {
  const none = (): Counts => ({ ',': 0, '\t': 0, ';': 0, '|': 0 });
  const lines: Counts[] = [];
  let counts = none();
  let quotedText = false;
  for (const char of `${start}\n`) {
    if (char === '"') quotedText = !quotedText;
    else if (quotedText) continue;
    else if (char === '\n' || char === '\r') {
      if (Object.values(counts).some((n) => n > 0) && lines.push(counts) === LINES_LOOKED_AT) break;
      counts = none();
    } else if (char in counts) counts[char as Separator] += 1;
  }
  return lines;
}

/**
 * The separator that stands most often in the first line. A title above the table, such as "Contacts, December 2026", doesn't
 * count: two lines below it that have none of its commas but the same number of another separator are the table.
 */
export function detectSeparator(start: string): Separator {
  const named = NAMED_SEPARATOR.exec(start)?.[1];
  if (named) return named as Separator;
  const [first, ...below] = countLines(start);
  if (!first) return ',';
  const best = mostOf(first);
  const table = below.find((line, i) => line[best] === 0 && below[i + 1]?.[mostOf(line)] === line[mostOf(line)]);
  return table ? mostOf(table) : best;
}

/**
 * Whether a cell is one that a quotation mark opened and none closed. The reader then goes on over the ends of the rows
 * until the next mark, and gives those rows as one text that begins with the mark.
 */
const ranOn = (cell: string, raw: string): boolean => cell.startsWith('"') && /[\r\n]/.test(cell) && !raw.includes(`"${cell.replaceAll('"', '""')}"`);

/** A cell with a space between its closing quotation mark and the separator, which the reader gives with its marks: `"q, r" `. */
function withoutMarks(cell: string, raw: string): string {
  const end = cell.trimEnd();
  if (end.length === cell.length || end.length < 2 || !end.startsWith('"') || !end.endsWith('"')) return cell;
  const text = end.slice(1, -1);
  return raw.includes(`"${text.replaceAll('"', '""')}"${cell.slice(end.length)}`) ? text : cell;
}

/** The rows of a CSV file. A blank line counts for the row numbers, which are the ones Excel shows. */
export async function* csvRows(content: AsyncIterable<Uint8Array>, encoding: Encoding, separator: Separator): AsyncGenerator<SheetRow> {
  const parser = parse({
    delimiter: separator, record_delimiter: ['\r\n', '\n', '\r'],
    relax_quotes: true, relax_column_count: true, max_record_size: MAX_ROW,
    // Some programs write a space after the separator. Without this a quote behind it is not seen as one.
    ltrim: true, raw: true,
  });
  const rows = pipeline(Readable.from(decodeText(content, encoding)), parser, () => undefined) as AsyncIterable<{ readonly raw: string; readonly record: string[] }>;
  let number = 0;
  try {
    for await (const { raw, record } of rows) {
      const cells = record.map((cell) => withoutMarks(cell, raw));
      number += 1;
      if (number === 1 && /^sep=.?$/i.test(cells[0]!) && cells.slice(1).every((cell) => cell === '')) continue;
      if (cells.some((cell) => ranOn(cell, raw))) throw neverClosed(number);
      yield { number, cells };
    }
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code !== 'string' || !code.startsWith('CSV_')) throw error;
    // Good rows that were read but not yet taken are lost with the error, so `number` may be behind the reader's count.
    const row = parser.info.records + 1;
    // The reader's own message quotes the file.
    throw new DataError('BAD_FILE', code === 'CSV_MAX_RECORD_SIZE'
      ? `Row ${row} of the file is too long. Most often a quotation mark in it is never closed. Correct that row and choose the file again.`
      : code === 'CSV_QUOTE_NOT_CLOSED' ? neverClosed(row).message
      : `Row ${row} of the file can't be read. Correct that row and choose the file again.`);
  }
}

const neverClosed = (row: number): DataError => new DataError('BAD_FILE', `Row ${row} of the file has a quotation mark that is never closed. Correct that row and choose the file again.`);
