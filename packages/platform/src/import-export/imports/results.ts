import type { Db, FieldValue } from '../../contracts.js';
import { utf8 } from '../files/streams.js';
import { dataRows, type OpenFile } from '../read/table.js';
import type { ExportColumn, ExportRow } from '../write/cells.js';
import { csvTexts } from '../write/csv.js';
import { rowsAfter, type ImportRecord, type ImportRow, type Outcome } from './store.js';

export type WhichResults = 'all' | 'succeeded' | 'failed';

const PAGE = 1000;
const WORDS: Readonly<Record<Outcome, string>> = { created: 'Created', updated: 'Updated', unchanged: 'Unchanged', failed: 'Failed' };
const PREVIEW_WORDS: Readonly<Record<Outcome, string>> = { created: 'To create', updated: 'To update', unchanged: 'Unchanged', failed: 'Will fail' };

/**
 * The rows of the file as they were, each with what became of it; after a preview, with what would. The failed ones
 * alone can be corrected and imported again: the added columns are not fields.
 */
export function resultsCsv(db: Db, record: ImportRecord, open: OpenFile, which: WhichResults): AsyncIterable<Uint8Array> {
  const undone = record.undo_counts !== null;
  const text = (label: string): ExportColumn => ({ label, type: 'string' });
  const columns = [...record.columns.map((c) => text(c.name)), text('Result'), text('Record ID'), text('Error'), ...(undone ? [text('Undo')] : [])];
  return utf8(csvTexts({ columns, rows: rows(db, record, open, which, undone) }));
}

async function* rows(db: Db, record: ImportRecord, open: OpenFile, which: WhichResults, undone: boolean): AsyncGenerator<ExportRow> {
  let page: ImportRow[] = [];
  let at = 0;
  let isLast = false;
  for await (const { number, cells } of dataRows(open, record.source)) {
    if (at >= page.length && !isLast) {
      page = await rowsAfter(db, record.id, number - 1, PAGE);
      isLast = page.length < PAGE;
      at = 0;
    }
    const found = page[at]?.row_no === number ? page[at++]! : null;
    const good = found !== null && found.outcome !== 'failed';
    if ((which === 'succeeded' && !good) || (which === 'failed' && good)) continue;
    const own: FieldValue[] = record.columns.map((c) => cells[c.index] ?? null);
    const result = found ? [(record.backed_up ? WORDS : PREVIEW_WORDS)[found.outcome], found.record_id, found.message] : ['Skipped', null, 'The import was stopped before it came to this row'];
    yield { cells: [...own, ...result, ...(undone ? [undoText(found)] : [])] };
  }
}

function undoText(row: ImportRow | null): string | null {
  if (!row?.undone) return null;
  const word = { restored: 'Put back', removed: 'Removed', kept: 'Left alone', failed: 'Not put back' }[row.undone];
  return row.undo_message ? `${word}: ${row.undo_message}` : word;
}
