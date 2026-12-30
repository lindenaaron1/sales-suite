import type { ReactNode } from 'react';
import { Button, ButtonIcon, Combobox, DatePicker, Input, InlineAlert } from '../../../ui';
import type { FieldDef } from '../../engine';
import { YES_NO } from '../../visibility/filters';
import { fieldOptions } from '../shared';
import { canFilter, chosenValues, operatorsOf, operatorWords, RELATIVE_DATES, relativeOf, startRow, typeOf, withFilterField, type FilterRow } from './rows';

export interface FilterInputsProps {
  readonly row: FilterRow;
  readonly fields: readonly FieldDef[];
  readonly onChange: (row: FilterRow) => void;
  readonly error?: string | null;
  readonly disabled?: boolean;
  /** Draws something beside the box of the value, or in its place. */
  readonly around?: (value: ReactNode) => ReactNode;
}
/** The field, the operator and the value of one filter. */
export function FilterInputs({ row, fields, onChange, error, disabled = false, around = (value) => value }: FilterInputsProps) {
  const field = fields.find((f) => f.name === row.field);
  const usable = fields.filter((f) => canFilter(f) || f.name === row.field);
  return (
    <>
      <Combobox label="Field" required searchable placeholder="Search fields..." disabled={disabled} options={fieldOptions(usable)} value={row.field || null} error={error}
        onChange={(name) => onChange(withFilterField(row, name ?? '', typeOf(fields.find((f) => f.name === name))))} />
      <Combobox label="Operator" required disabled={disabled} options={operatorsOf(typeOf(field)).map((o) => ({ value: o, label: operatorWords(o) }))} value={row.operation} onChange={(o) => o && onChange({ ...row, operation: o as FilterRow['operation'] })} />
      {around(<ValueInput field={field} value={row.value} disabled={disabled} onChange={(value) => onChange({ ...row, value })} />)}
    </>
  );
}

const DAY = 'DAY';
const BLANK = 'BLANK';

function ValueInput({ field, value, disabled, onChange }: { readonly field: FieldDef | undefined; readonly value: string; readonly disabled: boolean; readonly onChange: (value: string) => void }) {
  const type = typeOf(field);
  if (type === 'boolean') return <Combobox label="Value" required disabled={disabled} options={YES_NO} value={value.toLowerCase() === 'true' ? 'true' : 'false'} onChange={(v) => onChange(v === 'true' ? 'True' : 'False')} />;
  if (field?.picklist?.length) {
    const known = field.picklist.map((p) => p.value);
    return (
      <Combobox label="Value" multiple searchable={known.length > 8} disabled={disabled} hint="Choose none for blank." placeholder={value === '' ? 'Blank' : undefined}
        options={field.picklist.map((p) => ({ value: p.value, label: p.label }))} value={chosenValues(value, known)} onChange={(chosen) => onChange(chosen.join(','))} />
    );
  }
  if (type === 'date' || type === 'datetime') return <DayInput value={value} disabled={disabled} onChange={onChange} />;
  return <Input label="Value" disabled={disabled} value={value} hint={type === 'string' ? 'Separate several values with commas. Leave it empty for blank.' : 'Leave it empty for blank.'} onChange={onChange} />;
}

/** A day of the calendar, or one that moves along, such as "Last 7 days". */
function DayInput({ value, disabled, onChange }: { readonly value: string; readonly disabled: boolean; readonly onChange: (value: string) => void }) {
  const relative = relativeOf(value);
  const isDay = !relative && value !== '';
  const today = new Date().toLocaleDateString('en-CA');
  const choose = (v: string | null): void => onChange(v === null || v === BLANK ? '' : v === DAY ? today : v.includes('_N_') ? `${v}:7` : v);
  return (
    <>
      <Combobox label="Value" required disabled={disabled} searchable options={[{ value: DAY, label: 'A date' }, { value: BLANK, label: 'Blank' }, ...RELATIVE_DATES]} value={isDay ? DAY : relative?.key ?? BLANK} onChange={choose} />
      {isDay ? <DatePicker label="Date" required disabled={disabled} value={value.slice(0, 10)} onChange={(day) => day && onChange(day)} /> : null}
      {relative?.key.includes('_N_') ? <Input type="number" label="N" required disabled={disabled} min={1} max={3650} scale={0} value={relative.days ?? 7} onChange={(n) => onChange(`${relative.key}:${Math.max(1, n ?? 1)}`)} /> : null}
    </>
  );
}

export interface FilterListProps {
  readonly label: string;
  readonly rows: readonly FilterRow[];
  readonly fields: readonly FieldDef[];
  readonly onChange: (rows: readonly FilterRow[]) => void;
  readonly error?: string | null;
}
/** Filters under one another, as in the roll-up step of the field wizard. All of them have to be true. */
export function FilterList({ label, rows, fields, onChange, error }: FilterListProps) {
  return (
    <section aria-label={label} className="ob-filters">
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {rows.map((row, i) => (
        <div key={i} className="ob-filter-row">
          <FilterInputs row={row} fields={fields} onChange={(next) => onChange(rows.map((r, n) => (n === i ? next : r)))} />
          <ButtonIcon icon="utility:close" size="small" label={`Delete filter ${i + 1}`} onClick={() => onChange(rows.filter((_, n) => n !== i))} />
        </div>
      ))}
      <Button icon="utility:add" onClick={() => onChange([...rows, startRow()])}>Add Filter</Button>
    </section>
  );
}
