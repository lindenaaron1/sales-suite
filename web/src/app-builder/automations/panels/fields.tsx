import { useEffect, useMemo } from 'react';
import { Combobox, Spinner, type ListOption } from '../../../ui';
import type { FieldDef, Json, JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import type { CatalogObject } from '../flow';
import { objects, patch, put, putAt, text } from '../model/body';
import { asksYesNo, filterOperators, logicKind } from '../model/values';
import { typeIcon, typeWords } from '../model/scope';
import { ValueInput } from '../resources/ValueInput';
import { LogicInput, Rows } from './Conditions';
import { choicesOf, typeOfField, YES_NO_TYPE } from './types';

export function useObject(name: string): CatalogObject | null {
  const { scope, want } = useEditor();
  useEffect(() => want(name), [name, want]);
  return scope.catalog.find(name);
}

interface ObjectInputProps { readonly value: string; readonly disabled: boolean; readonly onChange: (object: string) => void; readonly label?: string; readonly required?: boolean }
export function ObjectInput({ value, disabled, onChange, label = 'Object', required = true }: ObjectInputProps) {
  const { objects: all } = useEditor();
  return <Combobox label={label} required={required} searchable placeholder="Search objects..." options={all} disabled={disabled} value={value || null} onChange={(v) => { if (v && v !== value) onChange(v); }} />;
}

interface FieldInputProps {
  readonly object: CatalogObject;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (field: string) => void;
  readonly only?: (f: FieldDef) => boolean;
  readonly label?: string;
  readonly none?: boolean;
  readonly required?: boolean;
}
export function FieldInput({ object, value, disabled, onChange, only, label = 'Field', none, required = true }: FieldInputProps) {
  const options = useMemo(() => {
    const list = object.fields.filter((f) => f.name === value || !only || only(f)).map((f): ListOption => ({ value: f.name, label: f.label, description: `${f.name}, ${typeWords(typeOfField(f)!)}`, icon: typeIcon(typeOfField(f)!) })).sort((a, b) => a.label.localeCompare(b.label));
    // A path through a lookup, or a field that is gone, stays as it is written.
    return value && !list.some((o) => o.value === value) ? [{ value, label: value }, ...list] : list;
  }, [object, value, only]);
  return <Combobox label={label} required={required} searchable noneOption={none} placeholder="Search fields..." options={options} disabled={disabled} value={value || null} onChange={(v) => { if ((v ?? '') !== value) onChange(v ?? ''); }} />;
}

const FILTER_WORDS = { and: 'All Conditions Are Met (AND)', or: 'Any Condition Is Met (OR)', custom: 'Custom Condition Logic Is Met' };
export interface FiltersProps {
  /** What holds `filterLogic` and `filters`. */
  readonly holder: JsonObject;
  readonly object: string;
  readonly disabled: boolean;
  readonly onChange: (holder: JsonObject, key?: string) => void;
  readonly noneLabel?: string;
  /** Changing and deleting always need a condition. */
  readonly must?: boolean;
  readonly atStart?: boolean;
  readonly label?: string;
}
/** Conditions on the fields of an object: which records to get, change or delete, or which start the automation. */
export function Filters({ holder, object: name, disabled, onChange, noneLabel, must = false, atStart = false, label = 'Condition Requirements' }: FiltersProps) {
  const object = useObject(name);
  if (!name) return null;
  if (!object) return <Spinner size="small" />;
  const list = objects(holder['filters']);
  const logic = text(holder['filterLogic']);
  const set = (filters: readonly JsonObject[], key?: string): void => onChange({ ...holder, filters: [...filters] }, key);
  const blank: JsonObject = { field: '', operator: 'EqualTo' };
  const none = list.length === 0;
  return (
    <div className="lb-form">
      <LogicInput label={label} logic={logic} count={list.length} disabled={disabled} words={FILTER_WORDS} none={must ? undefined : { label: noneLabel ?? 'None', on: none, choose: () => onChange({ ...holder, filterLogic: 'and', filters: [] }) }}
        onChange={(v) => onChange({ ...holder, filterLogic: v, filters: none ? [blank] : [...list] }, none ? undefined : 'logic')} />
      {none && !must ? null : (
        <Rows items={list} disabled={disabled} numbered={logicKind(logic) === 'custom'} what="Condition" addLabel="Add Condition" onAdd={() => set([...list, blank])}
          onRemove={(i) => onChange({ ...holder, filters: list.filter((_, n) => n !== i), ...(logicKind(logic) === 'custom' && { filterLogic: 'and' }) })}
          render={(f, i) => <FieldCondition field={text(f['field'])} operator={text(f['operator'])} value={f['value']} object={object} disabled={disabled} atStart={atStart} onChange={(next) => set(putAt(list, i, patch(f, { ...next })))} />} />
      )}
    </div>
  );
}

interface FieldTest { readonly field: string; readonly operator: string; readonly value: Json | undefined }
interface FieldConditionProps extends FieldTest {
  readonly object: CatalogObject;
  readonly disabled: boolean;
  readonly atStart?: boolean;
  readonly onChange: (next: FieldTest) => void;
}
/** Field, Operator, Value. */
export function FieldCondition({ field: name, operator, value, object, disabled, atStart = false, onChange }: FieldConditionProps) {
  const field = object.byName.get(name.toLowerCase());
  const type = typeOfField(field);
  const yesNo = asksYesNo(operator);
  return (
    <>
      <FieldInput object={object} value={name} disabled={disabled} onChange={(v) => onChange({ field: v, operator: 'EqualTo', value: undefined })} />
      <Combobox label="Operator" required disabled={disabled || !name} options={filterOperators(type?.type ?? 'string', operator, atStart)} value={operator}
        onChange={(v) => { if (v && v !== operator) onChange({ field: name, operator: v, value: asksYesNo(v) === yesNo ? value : asksYesNo(v) ? { booleanValue: true } : undefined }); }} />
      <ValueInput label="Value" disabled={disabled || !name} type={yesNo ? YES_NO_TYPE : operator === 'In' || operator === 'NotIn' ? type && { ...type, collection: true } : type} choices={yesNo ? null : choicesOf(field)} value={value} onChange={(v) => onChange({ field: name, operator, value: v })} />
    </>
  );
}

interface FieldValuesProps {
  readonly items: readonly JsonObject[];
  readonly object: string;
  readonly disabled: boolean;
  readonly right: 'createable' | 'updateable';
  readonly onChange: (items: readonly JsonObject[]) => void;
}
/** "Set Field Values": a field and what goes into it, row by row. */
export function FieldValues({ items, object: name, disabled, right, onChange }: FieldValuesProps) {
  const object = useObject(name);
  if (!name) return null;
  if (!object) return <Spinner size="small" />;
  const taken = new Set(items.map((i) => text(i['field'])));
  const only = (f: FieldDef): boolean => f[right] && !taken.has(f.name);
  return (
    <Rows items={items} disabled={disabled} what="Field" addLabel="Add Field" onAdd={() => onChange([...items, { field: '' }])} onRemove={(i) => onChange(items.filter((_, n) => n !== i))}
      render={(item, i) => {
        const field = object.byName.get(text(item['field']).toLowerCase());
        return (
          <>
            <FieldInput object={object} value={text(item['field'])} only={only} disabled={disabled} onChange={(v) => onChange(putAt(items, i, patch(item, { field: v, value: undefined })))} />
            <ValueInput label="Value" disabled={disabled || !item['field']} type={typeOfField(field)} choices={choicesOf(field)} value={item['value']} onChange={(v) => onChange(putAt(items, i, put(item, 'value', v)))} />
          </>
        );
      }} />
  );
}

export const requiredFields = (object: CatalogObject): readonly FieldDef[] =>
  object.fields.filter((f) => f.required && f.createable && f.defaultValue === undefined && !f.defaultValueFormula && !['boolean', 'picklist', 'name'].includes(f.type) && f.name !== 'OwnerId');
