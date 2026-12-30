import type { Json } from '../contracts.js';
import { withoutTags } from '../formula/markup.js';
import { isHiddenFrom } from '../records/access.js';
import { fieldType } from './catalog.js';
import type { FlowScreenField } from './metadata.js';
import { partInput, type PartDesign, type PartOutputs, type ScreenPart } from './screen-part.js';
import type { Scope } from './scope.js';
import { isRecord, type FlowRecord, type FlowValue } from './types.js';

export const TABLE_COMPONENT = 'flowruntime:datatable';

export const TABLE_OUTPUTS = [{ name: 'firstSelectedRow', label: 'First Selected Row' }, { name: 'selectedRows', label: 'Selected Rows' }] as const;

export type SelectionMode = 'SINGLE_SELECT' | 'MULTI_SELECT' | 'NO_SELECTION';

/** A column as the export writes it, inside one JSON text. */
export interface TableColumn {
  readonly apiName: string;
  readonly label?: string;
  readonly hasCustomHeaderLabel?: boolean;
  readonly customHeaderLabel?: string;
  readonly wrapText?: boolean;
  readonly type?: string;
}

/** More rows than this are not sent to a browser. */
const MOST_ROWS = 1500;

export function tableColumns(field: FlowScreenField): readonly TableColumn[] {
  try {
    const columns: unknown = JSON.parse(partInput(field, 'columns')?.stringValue || '[]');
    return Array.isArray(columns) ? columns.filter((c): c is TableColumn => typeof (c as TableColumn | null)?.apiName === 'string') : [];
  } catch {
    return [];
  }
}

export const headerOf = (column: TableColumn, label: string | undefined): string => (column.hasCustomHeaderLabel && column.customHeaderLabel) || label || column.label || column.apiName;

export function selectionMode(field: FlowScreenField): SelectionMode {
  const mode = partInput(field, 'selectionMode')?.stringValue;
  return mode === 'SINGLE_SELECT' || mode === 'NO_SELECTION' ? mode : 'MULTI_SELECT';
}

/** The object of the rows; null when the source is no collection of records. */
export function tableObject(field: FlowScreenField, design: PartDesign): string | null {
  const source = partInput(field, 'tableData')?.elementReference;
  const type = source ? design.typeOf(source) : null;
  return type?.type === 'record' && type.collection ? type.object ?? null : null;
}

const records = (value: FlowValue | undefined): FlowRecord[] => (Array.isArray(value) ? value.filter((v): v is FlowRecord => isRecord(v)) : isRecord(value) ? [value] : []);
const rowsOf = (field: FlowScreenField, scope: Scope): FlowRecord[] => records(scope.given(partInput(field, 'tableData')));
/** A record that is not saved yet has no id, and is known by its place. */
const keyOf = (row: FlowRecord, index: number): string => (typeof row.values['Id'] === 'string' ? row.values['Id'] : `row ${index}`);
const outputsOf = (rows: readonly FlowRecord[]): PartOutputs => ({ firstSelectedRow: rows[0] ?? null, selectedRows: [...rows] });
const limit = (field: FlowScreenField, name: string, scope: Scope): number | null => {
  const given = scope.given(partInput(field, name));
  return given === null || given === '' || Number.isNaN(Number(given)) ? null : Number(given);
};

/** A table of the records of a collection. What is chosen are rows of that collection, never what a browser sends. */
export const tablePart: ScreenPart = {
  extension: TABLE_COMPONENT, outputs: TABLE_OUTPUTS,
  outputType: (field, name, design) => {
    if (!TABLE_OUTPUTS.some((o) => o.name === name)) return null;
    const object = tableObject(field, design);
    return { type: 'record', collection: name === 'selectedRows', ...(object && { object }) };
  },
  problems: (field, design) => {
    if (!partInput(field, 'tableData')?.elementReference) return [`${field.name}: choose a Source Collection.`];
    const object = tableObject(field, design);
    if (!object) return [`${field.name}: the Source Collection isn't a collection of records.`];
    const columns = tableColumns(field);
    if (columns.length === 0) return [`${field.name}: add a column.`];
    return columns.filter((c) => !design.catalog.field(object, c.apiName)).map((c) => `${field.name}: the field ${c.apiName} doesn't exist on ${object}.`);
  },
  start: (field, scope) => {
    const mode = selectionMode(field);
    if (mode === 'NO_SELECTION') return outputsOf([]);
    const chosen = new Set(records(scope.given(partInput(field, 'preSelectedRows'))).map((r) => r.values['Id']).filter(Boolean));
    const rows = rowsOf(field, scope).filter((r) => chosen.has(r.values['Id']));
    return outputsOf(mode === 'SINGLE_SELECT' ? rows.slice(0, 1) : rows);
  },
  take: (field, answer, scope) => {
    const mode = selectionMode(field);
    const given = answer['selectedRows'];
    const wanted = new Set(mode !== 'NO_SELECTION' && Array.isArray(given) ? given.map(String) : []);
    const rows = rowsOf(field, scope).filter((r, i) => wanted.has(keyOf(r, i)));
    if (rows.length < wanted.size) return { outputs: outputsOf(rows), problem: 'A selected row is no longer in the table. Select again.' };
    return mode === 'SINGLE_SELECT' && rows.length > 1 ? { outputs: outputsOf(rows.slice(0, 1)), problem: 'Select only one row.' } : { outputs: outputsOf(rows) };
  },
  isEmpty: (outputs) => records(outputs['selectedRows']).length === 0,
  check: (field, outputs, scope) => {
    if (selectionMode(field) !== 'MULTI_SELECT') return null;
    const count = records(outputs['selectedRows']).length;
    const [least, most] = [limit(field, 'minRowSelection', scope), limit(field, 'maxRowSelection', scope)];
    if (least !== null && count < least) return `Select at least ${least} ${least === 1 ? 'row' : 'rows'}.`;
    return most !== null && count > most ? `Select no more than ${most} ${most === 1 ? 'row' : 'rows'}.` : null;
  },
  shown: (field, outputs, scope) => {
    const { program } = scope;
    const { catalog } = program.deps;
    const object = tableObject(field, { catalog, typeOf: (path) => program.typeOf(path) }) ?? '';
    const html = new Set<string>();
    // The records were read for the system, not for the person.
    const columns = tableColumns(field).flatMap((column) => {
      const def = catalog.field(object, column.apiName);
      if (def?.htmlFormatted) html.add(def.name);
      return def && !isHiddenFrom(scope.run.user, def) ? [{ name: def.name, label: headerOf(column, def.label), type: fieldType(def), scale: def.scale ?? null, wrapText: column.wrapText === true }] : [];
    });
    // Of a formula's link only the words: a table in an automation is for looking and choosing.
    const cell = (row: FlowRecord, name: string): Json => {
      const value = (scope.fieldOf(row, name) ?? null) as Json;
      return html.has(name) && typeof value === 'string' ? withoutTags(value) : value;
    };
    const rows = rowsOf(field, scope);
    const chosen = new Set(records(outputs['selectedRows']));
    const keys = new Set([...chosen].map((r) => r.values['Id']));
    return {
      label: String(scope.given(partInput(field, 'label')) ?? ''), shouldDisplayLabel: scope.given(partInput(field, 'shouldDisplayLabel')) === true,
      isShowSearchBar: scope.given(partInput(field, 'isShowSearchBar')) === true, selectionMode: selectionMode(field),
      required: scope.given(partInput(field, 'required')) === true, disabled: scope.given(partInput(field, 'disabled')) === true,
      minRowSelection: limit(field, 'minRowSelection', scope), maxRowSelection: limit(field, 'maxRowSelection', scope),
      columns, total: rows.length,
      rows: rows.slice(0, MOST_ROWS).map((row, i) => ({ id: keyOf(row, i), values: Object.fromEntries(columns.map((c) => [c.name, cell(row, c.name)])) })),
      selectedRows: rows.map((row, i) => [row, keyOf(row, i)] as const).filter(([row]) => (row.values['Id'] ? keys.has(row.values['Id']) : sameRow(chosen, row))).map(([, key]) => key),
    };
  },
};

/** Between clicks the run is stored as text, so a row without an id is known again only by what it holds. */
function sameRow(chosen: ReadonlySet<FlowRecord>, row: FlowRecord): boolean {
  const text = JSON.stringify(row.values);
  return [...chosen].some((c) => JSON.stringify(c.values) === text);
}
