import { useState } from 'react';
import type { FilterOperator } from '../../../../../packages/platform/src/contracts';
import { Button, Checkbox, Combobox, DatePicker, RadioGroup } from '../../../ui';
import { FilterInputs } from '../../objects/filters/FilterInputs';
import { canFilter, operatorsOf, operatorWords, typeOf } from '../../objects/filters/rows';
import { asFieldDef, isNumber, type FieldBook, type ReportField } from '../model/fields';
import type { CriterionEntry, TimeFrame } from '../model/report';
import { ALL_TIME, INTERVALS, scopeOptions } from '../model/words';
import { ApplyBar } from './FilterCard';

interface EditorProps<T> { readonly value: T; readonly book: FieldBook; readonly onApply: (value: T) => void; readonly onCancel: () => void }

const kind = (f: ReportField): string => (isNumber(f) ? 'number' : f.isDate ? 'date' : f.type === 'boolean' ? 'boolean' : 'text');
const COMPARED: readonly string[] = ['equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual'];

/** Field, operator and value of one filter; the value may also be another field. */
export function CriterionEditor({ value, book, onApply, onCancel, fixedField = false }: EditorProps<CriterionEntry> & { readonly fixedField?: boolean }) {
  const known = book.find(value.column);
  const [entry, setEntry] = useState<CriterionEntry>({ ...value, column: known?.name ?? value.column });
  const [tried, setTried] = useState(false);
  const field = book.find(entry.column);
  const fields = (fixedField && known ? [known] : book.all).map(asFieldDef).filter(canFilter);
  const others = field ? book.options((f) => kind(f) === kind(field) && f.name !== field.name) : [];
  const swap = (): void => setEntry({ ...entry, columnToColumn: !entry.columnToColumn, value: '', operator: COMPARED.includes(entry.operator) ? entry.operator : 'equals' });
  const apply = (): void => { setTried(true); if (entry.column && !(entry.columnToColumn && !entry.value)) onApply(entry); };
  return (
    <div className="lb-form">
      {entry.columnToColumn ? (
        <>
          <Combobox label="Field" required searchable disabled={fixedField} options={fields.map((f) => ({ value: f.name, label: f.label }))} value={entry.column || null} onChange={(column) => setEntry({ ...entry, column: column ?? '', value: '' })} />
          <Combobox label="Operator" required options={operatorsOf(field ? typeOf(asFieldDef(field)) : 'string').filter((o) => COMPARED.includes(o)).map((o) => ({ value: o, label: operatorWords(o) }))} value={entry.operator} onChange={(o) => o && setEntry({ ...entry, operator: o })} />
          <Combobox label="Field to compare with" required searchable options={others} value={entry.value || null} error={tried && !entry.value ? 'Choose a field.' : null} onChange={(other) => setEntry({ ...entry, value: other ?? '' })} />
        </>
      ) : <FilterInputs row={{ field: entry.column, operation: entry.operator as FilterOperator, value: entry.value }} fields={fields} disabled={false} error={tried && !entry.column ? 'Choose a field.' : null} onChange={(r) => setEntry({ ...entry, column: r.field, operator: r.operation, value: r.value })} />}
      {others.length > 0 && !fixedField ? <Button variant="base" className="rp-start" onClick={swap}>{entry.columnToColumn ? 'Use a value' : 'Use another field'}</Button> : null}
      {fixedField ? null : <Checkbox label="Locked" helpText="People who run the report can't change a locked filter." checked={entry.locked === true} onChange={(locked) => setEntry({ ...entry, locked })} />}
      <ApplyBar onCancel={onCancel} onApply={apply} />
    </div>
  );
}

/** The standard date filter: a date of the report type and its range. */
export function TimeEditor({ value, book, onApply, onCancel }: EditorProps<TimeFrame>) {
  const [frame, setFrame] = useState(value);
  const isAll = frame.interval === ALL_TIME || (frame.interval === 'INTERVAL_CUSTOM' && !frame.start && !frame.end && value.interval !== 'INTERVAL_CUSTOM');
  const [range, setRange] = useState(isAll || (frame.interval === 'INTERVAL_CUSTOM' && !frame.start && !frame.end) ? ALL_TIME : frame.interval);
  const options = [{ value: ALL_TIME, label: 'All Time' }, { value: 'INTERVAL_CUSTOM', label: 'Custom' }, ...INTERVALS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })))];
  const day = (v: string | null): string | null => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  const isWrong = range === 'INTERVAL_CUSTOM' && Boolean(frame.start && frame.end && frame.start > frame.end);
  const apply = (): void => {
    if (isWrong) return;
    onApply(range === ALL_TIME ? { ...frame, interval: 'INTERVAL_CUSTOM', start: null, end: null } : { ...frame, interval: range, ...(range !== 'INTERVAL_CUSTOM' && { start: null, end: null }) });
  };
  return (
    <div className="lb-form">
      <Combobox label="Date" required searchable options={book.options((f) => f.isDate)} value={book.find(frame.column)?.name ?? null} onChange={(column) => column && setFrame({ ...frame, column })} />
      <Combobox label="Range" required searchable options={options} value={range} onChange={(r) => r && setRange(r)} />
      {range === 'INTERVAL_CUSTOM' ? (
        <div className="rp-pair">
          <DatePicker label="Start Date" value={day(frame.start)} onChange={(start) => setFrame({ ...frame, start })} />
          <DatePicker label="End Date" value={day(frame.end)} error={isWrong ? 'The end is before the start.' : null} onChange={(end) => setFrame({ ...frame, end })} />
        </div>
      ) : null}
      <ApplyBar onCancel={onCancel} onApply={apply} />
    </div>
  );
}

/** "Show Me": whose records. */
export function ScopeEditor({ value, plural, onApply, onCancel }: Omit<EditorProps<string>, 'book'> & { readonly plural: string }) {
  const [scope, setScope] = useState(value === 'mine' ? 'user' : value);
  return (
    <div className="lb-form">
      <RadioGroup label="Show Me" options={scopeOptions(plural)} value={scope} onChange={setScope} />
      <ApplyBar onCancel={onCancel} onApply={() => onApply(scope)} />
    </div>
  );
}
