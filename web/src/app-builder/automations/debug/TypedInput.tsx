import { Combobox, DatePicker, DateTimeInput, Input, type FieldProps } from '../../../ui';
import type { FieldValue } from '../../engine';
import { isNumberType } from '../model/values';

export interface TypedInputProps extends FieldProps {
  readonly type: string;
  readonly choices?: readonly { readonly value: string; readonly label: string }[] | null;
  /** Undefined: left blank, so nothing is sent. */
  readonly value: FieldValue | undefined;
  readonly onChange: (value: FieldValue | undefined) => void;
}
/** One value for a debug run, in the control of its data type. */
export function TypedInput({ type, choices, value, onChange, ...field }: TypedInputProps) {
  const given = (v: string | null): void => onChange(v === null || v === '' ? undefined : v);
  const words = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  if (type === 'boolean') return <Combobox {...field} noneOption value={value === undefined ? null : String(value)} options={[{ value: 'true', label: 'True' }, { value: 'false', label: 'False' }]} onChange={(v) => onChange(v === null ? undefined : v === 'true')} />;
  if (choices?.length) return <Combobox {...field} noneOption value={words || null} options={choices} onChange={given} />;
  if (type === 'date') return <DatePicker {...field} value={words || null} onChange={given} />;
  if (type === 'datetime') return <DateTimeInput {...field} value={words || null} onChange={given} />;
  if (isNumberType(type as Parameters<typeof isNumberType>[0])) return <Input {...field} type="number" scale={null} value={typeof value === 'number' ? value : null} onChange={(v: number | null) => onChange(v ?? undefined)} />;
  return <Input {...field} value={words} onChange={(v: string) => given(v)} />;
}
