import { DataError } from '../errors.js';
import { MAX_COLUMNS } from './limits.js';
import type { OpenFile, SheetRow } from './table.js';
import { brokenWorkbook, decodeText, tooLarge, unzipEntry } from './zip.js';
import { attribute, elements, firstTag, richText, tags, unescapeXml } from './xml.js';

/** `zeros`: the format of an account or postal number, which the sheet shows with its leading zeros (`00000`, `000-00-0000`). */
export type Kind = 'number' | 'date' | 'duration' | 'percent' | { readonly zeros: string };

interface Workbook {
  readonly sheet: string;
  readonly shared: readonly string[];
  readonly kinds: readonly Kind[];
  /** By cell style, the name of the time behind it, as this program's export writes it for the second of two equal times in autumn. */
  readonly timeNames: readonly (string | null)[];
  /** Workbooks made on old Macs count days from 1904. */
  readonly from1904: boolean;
}

/** These are held in memory whole, on a server that others are working on. A file that needs more can come as CSV. */
const MAX_PART_BYTES = 10_000_000;
const MAX_SHARED_TEXT = 150_000_000;
/** What a text takes in memory besides its letters. */
const PER_TEXT = 40;
const MAX_ROW_NUMBER = 10_000_000;

/**
 * The rows of the first sheet, each cell as text: numbers without Excel's `.0`, percentages as `0.85%`, dates as
 * `2026-12-18` or `2026-12-18 14:40:00`, a duration as `25:30:00`. The file is read a few times from the start, because in the zip the shared texts
 * usually come after the sheet that needs them.
 */
export async function* xlsxRows(open: OpenFile): AsyncGenerator<SheetRow> {
  const book = await readWorkbook(open);
  let last = 0;
  for await (const xml of elements(open, book.sheet, 'row')) {
    const given = Number(attribute(/^<row\b([^>]*)>/.exec(xml)?.[1] ?? '', 'r'));
    // The results are kept by row number, so it must go up whatever the file says.
    const number = Number.isInteger(given) && given > last && given <= MAX_ROW_NUMBER ? given : last + 1;
    last = number;
    yield { number, cells: readCells(xml, book) };
  }
}

async function readWorkbook(open: OpenFile): Promise<Workbook> {
  const workbook = await wholeText(open, 'xl/workbook.xml');
  if (workbook === '') throw new DataError('BAD_FILE', 'This is not an Excel workbook (.xlsx).');
  const shared: string[] = [];
  let size = 0;
  for await (const item of elements(open, 'xl/sharedStrings.xml', 'si', MAX_SHARED_TEXT)) {
    size += item.length + PER_TEXT;
    if (size > MAX_SHARED_TEXT) throw tooLarge();
    shared.push(richText(item));
  }
  const styles = cellStyles(await wholeText(open, 'xl/styles.xml'));
  return {
    sheet: sheetPath(workbook, await wholeText(open, 'xl/_rels/workbook.xml.rels')), shared,
    kinds: styles.map((s) => s.kind), timeNames: styles.map((s) => s.timeName),
    from1904: /^(?:1|true)$/.test(attribute(firstTag(workbook, 'workbookPr')?.attributes ?? '', 'date1904') ?? ''),
  };
}

function sheetPath(workbook: string, relations: string): string {
  const sheet = firstTag(workbook, 'sheet')?.attributes;
  const id = sheet && attribute(sheet, 'r:id');
  for (const { attributes } of tags(relations, 'Relationship')) {
    if (attribute(attributes, 'Id') !== id) continue;
    const target = attribute(attributes, 'Target') ?? '';
    return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  throw brokenWorkbook();
}

async function wholeText(open: OpenFile, path: string): Promise<string> {
  let text = '';
  for await (const piece of decodeText(unzipEntry(open(), path, MAX_PART_BYTES))) text += piece;
  return text;
}

/** Whether each cell style shows a number, a date or a percentage: the cells themselves hold plain numbers. */
function cellStyles(styles: string): { readonly kind: Kind; readonly timeName: string | null }[] {
  const own = new Map<number, string>();
  // Excel allows a format 255 characters.
  for (const { attributes } of tags(styles, 'numFmt')) own.set(Number(attribute(attributes, 'numFmtId')), (attribute(attributes, 'formatCode') ?? '').slice(0, 1000));
  return [...tags(firstTag(styles, 'cellXfs')?.content ?? '', 'xf')].map(({ attributes }) => {
    const id = Number(attribute(attributes, 'numFmtId') ?? 0);
    const code = own.get(id);
    return code === undefined ? { kind: builtInKind(id), timeName: null } : { kind: kindOfFormat(code), timeName: timeNameOf(code) };
  });
}

/** Excel may put a backslash before each space when it saves the file again. */
function timeNameOf(code: string): string | null {
  return /^m\/d\/yyyy h:mm AM\/PM "([A-Z]{2,5}(?:[+-]\d{1,2}(?::\d\d)?)?)"(?:;@)?$/.exec(code.replaceAll('\\', ''))?.[1] ?? null;
}

function builtInKind(id: number): Kind {
  if (id === 9 || id === 10) return 'percent';
  if (id === 46) return 'duration';
  return (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58) ? 'date' : 'number';
}

export function kindOfFormat(code: string): Kind {
  // Texts in quotes, colours and conditions in brackets hold letters that mean nothing; [h] is a time.
  const zeros = code.replace(/\\(?=-)|"(-)"/g, '$1');
  if (/^0[0-]*0$/.test(zeros)) return { zeros };
  const bare = code.replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '').replace(/general/gi, '');
  // Only a duration goes on after 24 hours, and it has no day.
  if (/\[[hms]+\]/i.test(bare) && !/[dy]/i.test(bare)) return 'duration';
  return /[dmyhs]/i.test(bare) ? 'date' : bare.includes('%') ? 'percent' : 'number';
}

function readCells(xml: string, book: Workbook): string[] {
  const cells: string[] = [];
  let at = -1;
  for (const { attributes, content } of tags(xml, 'c')) {
    at = columnIndex(attribute(attributes, 'r') ?? '', at + 1);
    if (at > 16_383) throw brokenWorkbook();
    const text = cellText(attributes, content, book);
    // Excel writes down cells that only have a colour, as far as the last column.
    if (at >= cells.length && (text === '' || (at >= MAX_COLUMNS && text.trim() === ''))) continue;
    // One cell far out is enough to say that the file is too wide, and there may be one in each of a million rows.
    if (at >= MAX_COLUMNS) return [...Array<string>(at).fill(''), text];
    while (cells.length < at) cells.push('');
    cells[at] = text;
  }
  return cells;
}

function cellText(attributes: string, xml: string, book: Workbook): string {
  const type = attribute(attributes, 't');
  if (type === 'inlineStr') return richText(xml);
  const value = unescapeXml(firstTag(xml, 'v')?.content ?? '');
  if (value === '') return '';
  if (type === 's') return book.shared[Number(value)] ?? '';
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  if (type === 'str' || type === 'e' || type === 'd') return value;
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  const style = Number(attribute(attributes, 's') ?? 0);
  const kind = book.kinds[style] ?? 'number';
  if (kind === 'date') {
    const [text, name] = [dateText(number, book.from1904), book.timeNames[style]];
    // A day alone is its midnight, which can come twice too.
    return !name || !/-/.test(text) ? text : `${text.length > 10 ? text : `${text} 00:00:00`} ${name}`;
  }
  if (kind === 'duration') return durationText(number);
  if (kind === 'percent') return `${Number((number * 100).toPrecision(15))}%`;
  if (typeof kind === 'object' && Number.isSafeInteger(number) && number >= 0) return withZeros(number, kind.zeros);
  // String() writes a large number out in full: 5.55555010E9 is 5555550100.
  return String(number);
}

/** 2134 in `00000` is 02134. Digits that find no zero stand in front, as in Excel. */
function withZeros(number: number, zeros: string): string {
  const digits = String(number).padStart(zeros.replaceAll('-', '').length, '0');
  let at = digits.length;
  const text = [...zeros].reverse().map((sign) => (sign === '-' ? '-' : digits[--at]!)).reverse().join('');
  return digits.slice(0, at) + text;
}

/** 1.0625 days are 25:30:00. */
function durationText(days: number): string {
  const seconds = Math.round(days * 86_400);
  if (days < 0 || !Number.isSafeInteger(seconds)) return String(days);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(Math.floor(seconds / 3_600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

function dateText(serial: number, from1904: boolean): string {
  if (serial < 0 || serial > 2_958_466) return String(serial);
  // Excel believes there was a February 29, 1900, so its first two months are a day off.
  const start = from1904 ? Date.UTC(1904, 0, 1) : serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const text = new Date(start + Math.round(serial * 86_400) * 1000).toISOString();
  if (serial < 1) return text.slice(11, 19);
  return Number.isInteger(serial) ? text.slice(0, 10) : `${text.slice(0, 10)} ${text.slice(11, 19)}`;
}

function columnIndex(reference: string, fallback: number): number {
  const letters = /^[A-Z]+/.exec(reference)?.[0];
  if (!letters) return fallback;
  let n = 0;
  for (const letter of letters) n = n * 26 + (letter.charCodeAt(0) - 64);
  return n - 1;
}
