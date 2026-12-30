import type { ObjectDef, RunContext } from '../../contracts.js';
import { BIN_FIELD } from '../../db/names.js';
import type { Records } from '../../records/index.js';
import { valueType } from '../../records/index.js';
import { storedNames } from '../imports/rows.js';
import type { ExportColumn, ExportRow } from '../write/cells.js';
import { csvTexts } from '../write/csv.js';
import type { ZipEntry } from '../write/zip.js';
import { storedRows, type StoredTable } from './stored.js';
import { recordPages } from './tables.js';

/** The API name, also of a field that is in the bin. */
const FIELD_NAME = `CASE WHEN starts_with(field, '${BIN_FIELD}') THEN COALESCE((SELECT split_part(d.name, '.', 2) FROM crm_designs d WHERE d.id = substr(field, ${BIN_FIELD.length + 1})), field) ELSE field END`;

const HISTORY: StoredTable = {
  name: 'FieldHistory', from: 'crm_field_history', key: [{ sql: 'id', type: 'bigint' }],
  columns: [
    { label: 'Object', type: 'string', sql: 'object' }, { label: 'RecordId', type: 'id', sql: 'record_id' }, { label: 'Field', type: 'string', sql: FIELD_NAME },
    { label: 'OldValue', type: 'string', sql: 'old_value' }, { label: 'NewValue', type: 'string', sql: 'new_value' },
    { label: 'CreatedDate', type: 'datetime', sql: 'at' }, { label: 'CreatedById', type: 'id', sql: 'by_id' }, { label: 'Source', type: 'string', sql: 'source' }, { label: 'Through', type: 'string', sql: 'through' },
  ],
};

/**
 * A CSV for every object with all it stores, by API name and with ids: formulas
 * and roll-ups are left out, dates are ISO text in UTC. Field history and each of `more` is one more file.
 */
export async function* fullExport(records: Pick<Records, 'objects' | 'describe' | 'query'>, ctx: RunContext, more: readonly StoredTable[], onRow: () => void): AsyncGenerator<ZipEntry> {
  const objects = [...await records.objects()].sort((a, b) => a.name.localeCompare(b.name));
  for (const object of objects) yield { name: `${object.name}.csv`, texts: objectCsv(records, ctx, object, onRow) };
  for (const table of [HISTORY, ...more]) yield { name: `${table.name}.csv`, texts: csvTexts({ columns: table.columns, rows: storedRows(ctx.db, table, onRow) }) };
}

async function* objectCsv(records: Pick<Records, 'describe' | 'query'>, ctx: RunContext, object: ObjectDef, onRow: () => void): AsyncGenerator<string> {
  const describe = await records.describe(object.name);
  const names = storedNames(describe);
  const columns = names.map((name): ExportColumn => ({ label: name, type: valueType(describe.fields.find((f) => f.name === name)!) }));
  async function* rows(): AsyncGenerator<ExportRow> {
    for await (const page of recordPages(records, ctx, { object: object.name, fields: names })) {
      for (const { values } of page) {
        onRow();
        yield { cells: names.map((name) => values[name] ?? null) };
      }
    }
  }
  yield* csvTexts({ columns, rows: rows() });
}
