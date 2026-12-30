import { useId, useMemo, useState, type ReactNode } from 'react';
import type { Json, JsonObject } from '../../../../packages/platform/src/contracts.js';
import { money } from '../../lib/money';
import { DataTable, formatDate, formatDateTime, formatNumber, formatPercent, formatTime, Icon, SearchInput, useArea, type Column } from '../../ui';
import { partOfValue, type FlowPartProps } from './FlowParts';

export const FLOW_TABLE = 'flowruntime:datatable';

interface TableColumn { readonly name: string; readonly label: string; readonly type: string; readonly scale: number | null; readonly wrapText: boolean }
interface TableRow { readonly id: string; readonly values: JsonObject }

/** With more rows than this the table scrolls in its own box. */
const TALL = 10;
const HEIGHT = 407;

/** What a cell says. Phones and e-mail addresses are plain text, and of a formula's link the server sends only the words: a screen of an automation is for looking and choosing. */
export function cellText(value: Json, { type, scale }: Pick<TableColumn, 'type' | 'scale'>, timeZone: string): string {
  if (value === null || value === undefined || typeof value === 'object') return '';
  switch (type) {
    case 'boolean': return value === true ? 'True' : 'False';
    case 'date': return formatDate(String(value));
    case 'datetime': return formatDateTime(String(value), timeZone);
    case 'time': return formatTime(String(value));
    case 'currency': return money(Number(value), scale ?? 2);
    case 'percent': return formatPercent(Number(value), scale ?? 2);
    case 'double': case 'int': return formatNumber(Number(value), scale ?? 0);
    case 'multipicklist': return String(value).split(';').join('; ');
    default: return String(value);
  }
}

/** The rows chosen on a screen go to the server by their ids, without the table itself. */
export const chosenRows = (value: Json): Json => {
  const now = partOfValue(value);
  return Array.isArray(now['rows']) ? { selectedRows: now['selectedRows'] ?? [] } : value;
};

/** The Data Table component: the records of a collection, to look at or to choose from. */
export function FlowTable({ value, error, onChange }: FlowPartProps) {
  const now = partOfValue(value);
  const { timeZone } = useArea();
  const [find, setFind] = useState('');
  const radios = useId();
  const columns = (now['columns'] ?? []) as unknown as readonly TableColumn[];
  const rows = (now['rows'] ?? []) as unknown as readonly TableRow[];
  const selected = Array.isArray(now['selectedRows']) ? now['selectedRows'].map(String) : [];
  const label = typeof now['label'] === 'string' ? now['label'] : '';
  const mode = now['selectionMode'];
  const fixed = now['disabled'] === true;
  const words = find.trim().toLowerCase();
  const shown = useMemo(() => (words ? rows.filter((r) => columns.some((c) => cellText(r.values[c.name] ?? null, c, timeZone).toLowerCase().includes(words))) : rows), [rows, columns, words, timeZone]);
  const choose = (ids: readonly string[]): void => { if (!fixed) onChange({ ...now, selectedRows: [...ids] }); };
  const cell = (row: TableRow, c: TableColumn): ReactNode => {
    if (c.type === 'boolean') return row.values[c.name] === true ? <Icon name="utility:check" size="xx-small" title="True" /> : <span className="slds-assistive-text">False</span>;
    return cellText(row.values[c.name] ?? null, c, timeZone);
  };
  const pick: Column<TableRow> = {
    id: ' pick', label: 'Select', noMenu: true, width: 60,
    render: (row) => <input type="radio" name={radios} aria-label={`Select ${cellText(row.values[columns[0]!.name] ?? null, columns[0]!, timeZone) || 'row'}`} disabled={fixed} checked={selected.includes(row.id)} onChange={() => choose([row.id])} />,
  };
  const total = typeof now['total'] === 'number' ? now['total'] : rows.length;
  return (
    <div role="group" aria-label={label || 'Data Table'} className={error ? 'slds-form-element slds-has-error' : 'slds-form-element'}>
      {now['shouldDisplayLabel'] === true && label && <h3 className="dl-flow-title">{now['required'] === true && <abbr className="slds-required" title="required">* </abbr>}{label}</h3>}
      {now['isShowSearchBar'] === true && <SearchInput label="Search this table" placeholder="Search this table..." value={find} onChange={setFind} />}
      <DataTable label={label || 'Data Table'} rows={shown} rowId={(r) => r.id} height={shown.length > TALL ? HEIGHT : undefined}
        columns={[...(mode === 'SINGLE_SELECT' && columns.length ? [pick] : []), ...columns.map((c): Column<TableRow> => ({
          id: c.name, label: c.label, noMenu: true, wrap: c.wrapText, align: ['currency', 'double', 'int', 'percent'].includes(c.type) ? 'right' : 'left', render: (row) => cell(row, c), text: (row) => cellText(row.values[c.name] ?? null, c, timeZone),
        }))]}
        {...(mode === 'MULTI_SELECT' && !fixed && { selected, onSelectedChange: choose })} />
      {total > rows.length && <p className="slds-text-color_weak">The first {rows.length.toLocaleString('en-US')} of {total.toLocaleString('en-US')} records.</p>}
      {error && <div className="slds-form-element__help" role="alert">{error}</div>}
    </div>
  );
}
