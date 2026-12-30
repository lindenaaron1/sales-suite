import type { FieldValue } from '../../contracts.js';
import { DataError } from '../errors.js';
import { moneyPlaces, moneySign } from '../../money.js';
import { columnLetters, escapeXml } from '../read/xml.js';
import { daySerial, isNumeric, momentSerial, type ExportColumn, type ExportTable } from './cells.js';
import { zipped, type ZipEntry } from './zip.js';

const MAX_ROWS = 1_048_576;
export const MAX_CELL = 32_767;

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Number formats; a cell's style is its place here, doubled, plus one when it is bold. */
const FORMATS = ['General', '#,##0', '#,##0.0', '#,##0.00', '#,##0.0000', '$#,##0', '$#,##0.00', '0%', '0.00%', 'm/d/yyyy', 'm/d/yyyy h:mm AM/PM'] as const;
type Format = (typeof FORMATS)[number];

/** An Excel workbook with one sheet, made while it is read. */
export function xlsxBytes(table: ExportTable, options: XlsxOptions): AsyncIterable<Uint8Array> {
  return zipped(parts(table, options));
}

export interface XlsxOptions {
  readonly timeZone: string;
  /** Told of each text that is longer than a cell can hold and loses its end. */
  readonly onCut?: (() => void) | undefined;
}

function* parts(table: ExportTable, options: XlsxOptions): Generator<ZipEntry> {
  yield { name: '[Content_Types].xml', texts: one(`${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`) };
  yield { name: '_rels/.rels', texts: one(`${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) };
  yield { name: 'xl/workbook.xml', texts: one(`${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><bookViews><workbookView/></bookViews><sheets><sheet name="${escapeXml(sheetName(table.name))}" sheetId="1" r:id="rId1"/></sheets></workbook>`) };
  yield { name: 'xl/_rels/workbook.xml.rels', texts: one(`${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`) };
  const names: string[] = [];
  yield { name: 'xl/worksheets/sheet1.xml', texts: sheet(table, options, names) };
  // After the sheet, which says which names of a time it needs.
  yield { name: 'xl/styles.xml', texts: one(styles(names)) };
}

async function* one(text: string): AsyncGenerator<string> {
  yield text;
}

/** Excel refuses longer names and these characters. */
function sheetName(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Export';
}

const MOMENT = 'm/d/yyyy h:mm AM/PM';
/** The format of the second of two equal times in autumn: still a date, with the name of the time behind it. */
const namedMoment = (name: string): string => `${MOMENT} "${name}"`;

/** Excel takes a dollar as it is, and any other sign between quotes. */
const withSign = (format: string): string => (moneySign() === '$' ? format : format.replace('$', () => `"${moneySign()}"`));

function styles(names: readonly string[]): string {
  const formats = [...FORMATS.map(withSign), ...names.map(namedMoment)];
  const own = formats.slice(1).map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escapeXml(code)}"/>`).join('');
  const looks = formats.flatMap((_, i) => [0, 1].map((font) => `<xf numFmtId="${i === 0 ? 0 : 163 + i}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`));
  return `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="${formats.length - 1}">${own}</numFmts>`
    + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${looks.length}">${looks.join('')}</cellXfs></styleSheet>`;
}

async function* sheet({ columns, rows }: ExportTable, options: XlsxOptions, names: string[]): AsyncGenerator<string> {
  const letters = columns.map((_, i) => columnLetters(i));
  const widths = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${widthOf(c)}" customWidth="1"/>`).join('');
  yield `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `${columns.length > 0 ? `<cols>${widths}</cols>` : ''}<sheetData><row r="1">${columns.map((c, i) => textCell(`${letters[i]}1`, c.label, true)).join('')}</row>`;
  let number = 1;
  for await (const { cells, bold = false, as } of rows) {
    number += 1;
    if (number > MAX_ROWS) throw new DataError('TOO_LARGE', `An Excel sheet holds at most ${MAX_ROWS.toLocaleString('en-US')} rows. Choose CSV for this export.`);
    let xml = `<row r="${number}">`;
    columns.forEach((column, i) => { xml += cell(`${letters[i]}${number}`, as?.[i] ?? column, cells[i] ?? null, bold, options, names); });
    yield `${xml}</row>`;
  }
  yield '</sheetData></worksheet>';
}

/** Excel shows ##### for a number or a date that is wider than its column. */
function widthOf({ label, type }: ExportColumn): number {
  const usual = type === 'datetime' ? 26 : type === 'currency' ? 19 : isNumeric(type) || type === 'date' || type === 'boolean' ? 12 : 24;
  return Math.min(Math.max(usual, label.length + 2), 50);
}

function cell(at: string, column: ExportColumn, value: FieldValue, bold: boolean, { timeZone, onCut }: XlsxOptions, names: string[]): string {
  if (value === null || value === '') return '';
  if (typeof value === 'boolean') return `<c r="${at}"${style('General', bold)} t="b"><v>${value ? 1 : 0}</v></c>`;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    // A field keeps 10 for ten percent, Excel 0.1.
    const shown = column.type === 'percent' ? Number((value / 100).toPrecision(15)) : value;
    return numberCell(at, shown, numberFormat(column, shown), bold);
  }
  const day = column.type === 'date' ? daySerial(value) : null;
  if (day !== null) return numberCell(at, day, 'm/d/yyyy', bold);
  const moment = column.type === 'datetime' ? momentSerial(value, timeZone) : null;
  if (moment !== null) {
    if (moment.name === null) return numberCell(at, moment.serial, MOMENT, bold);
    if (!names.includes(moment.name)) names.push(moment.name);
    return `<c r="${at}" s="${(FORMATS.length + names.indexOf(moment.name)) * 2 + (bold ? 1 : 0)}"><v>${moment.serial}</v></c>`;
  }
  if (value.length > MAX_CELL) onCut?.();
  return textCell(at, value, bold);
}

function numberFormat({ type, scale = 0 }: ExportColumn, value: number): Format {
  if (type === 'currency') return moneyPlaces(value, scale) > 0 ? '$#,##0.00' : '$#,##0';
  if (type === 'percent') return scale > 0 ? '0.00%' : '0%';
  if (!isNumeric(type)) return 'General';
  return scale === 0 ? '#,##0' : scale === 1 ? '#,##0.0' : scale === 2 ? '#,##0.00' : '#,##0.0000';
}

const style = (format: Format, bold: boolean): string => {
  const id = FORMATS.indexOf(format) * 2 + (bold ? 1 : 0);
  return id === 0 ? '' : ` s="${id}"`;
};

function numberCell(at: string, value: number, format: Format, bold: boolean): string {
  return `<c r="${at}"${style(format, bold)}><v>${value}</v></c>`;
}

/** A text cell stays text whatever it starts with: Excel runs only what stands in a formula element. */
function textCell(at: string, text: string, bold: boolean): string {
  return `<c r="${at}"${style('General', bold)} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text.slice(0, MAX_CELL))}</t></is></c>`;
}
