import { useRef, type ReactNode } from 'react';
import type { BulkResult, BulkUpdateRequest, DescribeView, ListResult, RecordView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, FieldValue as Value, RecordValues } from '../../../../packages/platform/src/contracts.js';
import { controllingOf } from '../../../../packages/platform/src/field-rules.js';
import { Button, Checkbox, formatDate, formatDateTime, formatNumber, formatPercent, Popover, splitMulti, type CellEditorProps, type Column } from '../../ui';
import { money } from '../../lib/money';
import { fieldNamed, type RecordRef } from '../api/context';
import { NO_ERRORS, partsOfField, sameValue, type Draft } from '../fields/draft';
import { FieldInput } from '../fields/FieldInput';
import { FieldValue, PathValue } from '../fields/FieldValue';
import { lookupStep, typeOf } from '../fields/kinds';
import { wordsAt } from '../fields/words';
import type { Links } from '../nav/links';

/** A changed cell: the values it writes (a field of several parts writes them all) and the name of a chosen record. */
export interface CellDraft {
  readonly values: RecordValues;
  readonly names: Readonly<Record<string, string>>;
  /** For every ticked row, not only this one. */
  readonly all?: boolean;
  /** What is wrong with the text in the cell's box: Save waits until it is right. */
  readonly problem?: string | null;
}
export type RowDrafts = Readonly<Record<string, Readonly<Record<string, CellDraft>>>>;

/** The rows with a cell that holds no readable value, and what is wrong with it. */
export const unreadable = (drafts: RowDrafts, describe: DescribeView | null | undefined): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(drafts).flatMap(([id, cells]) => {
    const wrong = Object.entries(cells).flatMap(([name, { problem }]) => (problem ? [`${fieldNamed(describe, name)?.label ?? name}: ${problem}`] : []));
    return wrong.length ? [[id, wrong.join('\n')]] : [];
  }));

/** A value that is not saved yet, written as the server would. */
export function draftText(field: FieldDef, value: Value | undefined, timeZone: string): string {
  if (value === null || value === undefined || value === '') return '';
  switch (typeOf(field)) {
    case 'date': return formatDate(String(value));
    case 'datetime': return formatDateTime(String(value), timeZone);
    case 'currency': return money(value as number, field.scale ?? 2);
    case 'percent': return formatPercent(value as number, field.scale ?? 0);
    case 'int': case 'double': return formatNumber(value as number, field.scale ?? 0);
    case 'multipicklist': return splitMulti(String(value)).join('; ');
    case 'picklist': return field.picklist?.find((p) => p.value === value)?.label ?? String(value);
    default: return String(value);
  }
}

/** The row with its unsaved changes in it. */
export function withDrafts(record: RecordView, drafts: RowDrafts[string] | undefined, describe: DescribeView, timeZone: string): RecordView {
  if (!drafts) return record;
  const values = { ...record.values };
  const display = { ...record.display };
  for (const [name, draft] of Object.entries(drafts)) {
    Object.assign(values, draft.values);
    const field = fieldNamed(describe, name);
    if (field) display[name] = draft.names[name] ?? (partsOfField(field).length > 1 ? partsOfField(field).map((p) => draft.values[p]).filter((v) => v !== null && v !== undefined && v !== '').join(field.type === 'location' ? ', ' : ' ') : draftText(field, draft.values[name], timeZone));
  }
  return { ...record, values, display };
}

/**
 * What a changed row sends. With the time it was last saved, somebody else's newer change is not overwritten. `began` is
 * the row as it was when its first cell was changed: a list that was read again meanwhile counts as seen only where the
 * changed fields still hold the same.
 */
export function updateOf(id: string, drafts: RowDrafts[string], rows: readonly RecordView[], began?: RecordView): BulkUpdateRequest['updates'][number] {
  const values = Object.assign({}, ...Object.values(drafts).map((c) => c.values)) as RecordValues;
  const now = rows.find((r) => r.id === id);
  const seen = !began || (now && Object.keys(values).every((f) => sameValue(now.values[f], began.values[f]))) ? now : began;
  const at = seen?.values['LastModifiedDate'];
  return { id, values, ...(typeof at === 'string' && { lastModified: at }) };
}
/** The rows to read again after a save: those that were saved, and those somebody else had changed. */
export const toReadAgain = (object: string, ids: readonly string[], results: BulkResult['results']): readonly RecordRef[] =>
  ids.filter((_, i) => results[i]?.ok || results[i]?.errors.some((e) => e.code === 'STALE_RECORD')).map((id) => ({ object, id }));

interface ColumnOptions {
  readonly describe: DescribeView;
  readonly inlineEdit: boolean;
  readonly wrap: boolean;
  readonly links: Links;
  readonly selected: readonly string[];
  /** The list has a column with the record's own name. */
  readonly named?: boolean;
  /** "Recently Viewed", where only the name is a link. */
  readonly recent?: boolean;
}
export function columnOf(column: Omit<ListResult['columns'][number], 'searchable'>, { describe, inlineEdit, wrap, links, selected, named = false, recent = false }: ColumnOptions): Column<RecordView> {
  const { field: path, label, sortable, width } = column;
  const field = fieldNamed(describe, path);
  const controlling = field && controllingOf(field, describe.fields);
  // A lead opens from its Company as well: a list of leads may have no Name column.
  const isName = path === describe.nameField || (describe.name === 'Lead' && path === 'Company' && !recent);
  const strong = path === describe.nameField || !named;
  const [, last, further] = path.split('.');
  const lookup = !further && (last === 'Name' || (last === 'Alias' && !recent)) ? lookupStep(describe, path) : undefined;
  const show = (r: RecordView): ReactNode => {
    if (isName) return <a className={strong ? 'dl-name-link' : undefined} href={links.record(r.object, r.id)}>{r.display[path] || '(no name)'}</a>;
    if (lookup) return <FieldValue field={lookup} record={{ ...r, display: { ...r.display, [lookup.name]: r.display[path] ?? '' } }} short />;
    if (!field) return <PathValue record={r} path={path} />;
    // A list shows a phone number as text; it is a link on the record's own page.
    if (typeOf(field) === 'phone') return r.display[path] ?? '';
    return <FieldValue field={field} record={r} short />;
  };
  return {
    id: path, label, sortable, wrap, minWidth: isName ? 140 : undefined, width,
    text: (r) => wordsAt(r, path),
    // A date stands at the right of its cell, a number at the left.
    cellAlign: field && typeOf(field) === 'date' ? 'right' : undefined,
    render: show,
    ...(field && inlineEdit && column.editable && {
      // Which values a dependent picklist offers is only known where the list also reads the field it depends on.
      editable: (r: RecordView) => r.access.edit && (!controlling || controlling.name in r.values),
      value: (r: RecordView): CellDraft => ({ values: Object.fromEntries(partsOfField(field).map((p) => [p, r.values[p] ?? null])), names: { [path]: r.display[path] ?? '' } }),
      editor: (props: CellEditorProps<RecordView>) => <CellEditor {...props} describe={describe} field={field} selected={selected} />,
    }),
  };
}

const nothing = (): void => undefined;
function CellEditor({ row, value, onChange, commit, cancel, describe, field, selected }: CellEditorProps<RecordView> & { readonly describe: DescribeView; readonly field: FieldDef; readonly selected: readonly string[] }) {
  const now = value as CellDraft;
  const box = useRef<HTMLDivElement>(null);
  const many = selected.length > 1 && selected.includes(row.id);
  const draft: Draft = {
    values: { ...row.values, ...now.values }, names: now.names, errors: NO_ERRORS, changed: () => false, changes: () => now.values, fail: nothing, restart: nothing, problems: () => ({}),
    flag: (_name, problem) => onChange({ ...now, problem }),
    set: (name, to, words) => onChange({ ...now, values: { ...now.values, [name]: to }, names: words === undefined ? Object.fromEntries(Object.entries(now.names).filter(([n]) => n !== field.name)) : { ...now.names, [name]: words } }),
  };
  const input = <FieldInput describe={describe} field={field} draft={draft} hideLabel={!many} recordId={row.id} autoFocus />;
  if (!many) return <div className="dl-cell-editor">{input}</div>;
  return (
    <div className="dl-cell-editor dl-cell-editor_many" ref={box}>
      <Popover open anchor={box} onClose={cancel} align="start" label={`Edit ${field.label}`} nubbin={false} hideClose footer={<div className="dl-publisher-foot"><Button onClick={cancel}>Cancel</Button><Button variant="brand" onClick={commit}>Apply</Button></div>}>
        <div className="dl-form">{input}<Checkbox label={`Update ${selected.length} selected items`} checked={now.all === true} onChange={(all) => onChange({ ...now, all })} /></div>
      </Popover>
    </div>
  );
}
