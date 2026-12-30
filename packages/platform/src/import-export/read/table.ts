import { DataError } from '../errors.js';
import { csvRows, detectEncoding, detectSeparator, type Encoding, type Separator } from './csv.js';
import { MAX_COLUMNS, rests } from './limits.js';
import { columnLetters } from './xml.js';
import { xlsxRows } from './xlsx.js';
import { decodeText } from './zip.js';

/** Opens the file from its start; called again for every pass over it. */
export type OpenFile = () => AsyncIterable<Uint8Array>;

export interface SheetRow {
  /** As a spreadsheet program numbers it: the headings are usually row 1. */
  readonly number: number;
  readonly cells: readonly string[];
}

/** How to read the file: found out once, when it is uploaded. */
export type TableSource =
  | { readonly format: 'csv'; readonly encoding: Encoding; readonly separator: Separator }
  | { readonly format: 'xlsx' };

export interface TableColumn {
  /** The heading, made unique: a second "reason to call" is "reason to call (2)". */
  readonly name: string;
  readonly index: number;
  readonly samples: readonly string[];
  /** Its dates have the day first: some can be read in no other way (25/04/2026), and fewer or none only the other way. */
  readonly dayFirst?: true;
  /** Its numbers have a point for decimals: some can be read in no other way (12.5). Without that 1.200 may mean 1,200. */
  readonly pointDecimals?: true;
}

export interface TableInfo {
  readonly source: TableSource;
  readonly columns: readonly TableColumn[];
  readonly rowCount: number;
}

export interface ReadHints {
  readonly encoding?: Encoding;
  readonly separator?: Separator;
}

const SAMPLES = 3;
export const MAX_ROWS = 1_048_576;

export async function detectSource(open: OpenFile, hints: ReadHints = {}): Promise<TableSource> {
  const start = await firstBytes(open, 65_536);
  if (start.length === 0) throw new DataError('BAD_FILE', 'The file is empty.');
  if (start[0] === 0x50 && start[1] === 0x4b && start[2] === 3 && start[3] === 4) return { format: 'xlsx' };
  // The first bytes of Excel's old format, which password-protected .xlsx files use too.
  if (start[0] === 0xd0 && start[1] === 0xcf && start[2] === 0x11 && start[3] === 0xe0) {
    throw new DataError('BAD_FILE', "This is an old .xls file or a workbook with a password. Save it in Excel as .xlsx without a password, or as CSV, and choose it again.");
  }
  const encoding = hints.encoding ?? await detectEncoding(open());
  let text = '';
  for await (const piece of decodeText(oneByOne([start]), encoding)) text += piece;
  if (text.includes('\0')) throw new DataError('BAD_FILE', 'This is not a CSV or Excel file.');
  return { format: 'csv', encoding, separator: hints.separator ?? detectSeparator(text) };
}

async function* oneByOne(list: readonly Uint8Array[]): AsyncGenerator<Uint8Array> {
  yield* list;
}

async function firstBytes(open: OpenFile, size: number): Promise<Uint8Array> {
  const found: Uint8Array[] = [];
  let length = 0;
  for await (const piece of open()) {
    found.push(piece);
    length += piece.length;
    if (length >= size) break;
  }
  return Buffer.concat(found).subarray(0, size);
}

/** Every row that holds something, no wider than a file may be. */
async function* filledRows(open: OpenFile, source: TableSource): AsyncGenerator<SheetRow> {
  const rows = source.format === 'xlsx' ? xlsxRows(open) : csvRows(open(), source.encoding, source.separator);
  const rest = rests();
  for await (const { number, cells } of rows) {
    const pause = rest();
    if (pause) await pause;
    let last = cells.length - 1;
    while (last >= 0 && cells[last]!.trim() === '') last--;
    if (last < 0) continue;
    if (last >= MAX_COLUMNS) throw new DataError('TOO_LARGE', `Row ${number} of the file has something in column ${columnLetters(last)}. A file can have ${MAX_COLUMNS.toLocaleString('en-US')} columns at most: delete what you don't need, save it and choose it again.`);
    yield { number, cells: cells.length > MAX_COLUMNS ? cells.slice(0, MAX_COLUMNS) : cells };
  }
}

/** The rows under the headings. */
export async function* dataRows(open: OpenFile, source: TableSource): AsyncGenerator<SheetRow> {
  let isHeading = true;
  for await (const row of filledRows(open, source)) {
    if (!isHeading) yield row;
    isHeading = false;
  }
}

/** Reads the whole file once: its headings, a few examples of each column, and how many rows there are. */
export async function inspectTable(open: OpenFile, hints: ReadHints = {}): Promise<TableInfo> {
  const source = await detectSource(open, hints);
  let headings: readonly string[] | null = null;
  const samples: string[][] = [];
  const signs: Signs[] = [];
  let rowCount = 0;
  for await (const { cells } of filledRows(open, source)) {
    if (!headings) {
      headings = cells;
      continue;
    }
    rowCount += 1;
    if (rowCount > MAX_ROWS) throw new DataError('TOO_LARGE', `The file has more than ${MAX_ROWS.toLocaleString('en-US')} rows. Split it into smaller files.`);
    cells.forEach((cell, i) => {
      const found = (samples[i] ??= []);
      const text = cell.trim();
      noteSigns((signs[i] ??= { dayFirst: 0, monthFirst: 0, pointDecimals: false }), text);
      if (found.length < SAMPLES && text !== '' && !found.includes(text)) found.push(text.length > 100 ? `${text.slice(0, 100)}…` : text);
    });
  }
  if (rowCount === 0) throw new DataError('BAD_FILE', 'The file has no rows under its headings.');
  return { source, columns: nameColumns(headings ?? [], samples, signs), rowCount };
}

/** How the dates and numbers of a column are written, by the cells that leave no doubt. */
interface Signs { dayFirst: number; monthFirst: number; pointDecimals: boolean }

function noteSigns(signs: Signs, text: string): void {
  const [, one, two] = /^(\d{1,2})[/-](\d{1,2})[/-](?:\d{4}|\d{2})(?!\d)/.exec(text) ?? [];
  if (one && Number(one) > 12 && Number(two) <= 12) signs.dayFirst += 1;
  if (one && Number(two) > 12 && Number(one) <= 12) signs.monthFirst += 1;
  signs.pointDecimals ||= /^\D*(?:\d*\.(?:\d{1,2}|\d{4,})|0*\.\d{3}|\d{4,}\.\d{3}|\d{1,3}(?:,\d{3})+\.\d+)\D*$/.test(text);
}

function nameColumns(headings: readonly string[], samples: readonly (readonly string[] | undefined)[], signs: readonly (Signs | undefined)[]): TableColumn[] {
  const used = new Set<string>();
  /** The number that the next heading of the same words begins with. */
  const next = new Map<string, number>();
  return Array.from({ length: Math.max(headings.length, samples.length) }, (_, index) => {
    const heading = (headings[index] ?? '').replace(/\s+/g, ' ').trim();
    if (heading === '' && !samples[index]?.length) return null;
    const base = heading || `Column ${columnLetters(index)}`;
    let name = base;
    let n = next.get(base.toLowerCase()) ?? 2;
    for (; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    next.set(base.toLowerCase(), n);
    used.add(name.toLowerCase());
    const { dayFirst = 0, monthFirst = 0, pointDecimals = false } = signs[index] ?? {};
    return { name, index, samples: samples[index] ?? [], ...(dayFirst > monthFirst && { dayFirst: true as const }), ...(pointDecimals && { pointDecimals: true as const }) };
  }).filter((column) => column !== null);
}
