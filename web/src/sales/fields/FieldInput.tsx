import { useEffect, useRef } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, FieldValue as Value, RecordValues } from '../../../../packages/platform/src/contracts.js';
import { filterSources } from '../../../../packages/platform/src/field-rules.js';
import { Checkbox, Combobox, DatePicker, DateTimeInput, focusControl, Input, RichTextEditor, Textarea, TimePicker, type FieldProps } from '../../ui';
import { fieldNamed, useCrm, useLoad } from '../api/context';
import { MultiPicklist, Picklist } from './Choices';
import { partsOfField, type Draft } from './draft';
import { typeOf } from './kinds';
import { RecordLookup } from './RecordLookup';

export { RecordLookup } from './RecordLookup';

export interface FieldInputProps {
  readonly describe: DescribeView;
  readonly field: FieldDef;
  readonly draft: Draft;
  readonly required?: boolean;
  /** The record being changed, so that a lookup can leave it out. */
  readonly recordId?: string | null;
  readonly hideLabel?: boolean;
  readonly autoFocus?: boolean;
  readonly timeZone?: string;
  readonly label?: string;
}

/** The control of each type of field. */
export function FieldInput(props: FieldInputProps) {
  const { field, autoFocus } = props;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) focusControl(box.current);
  }, [autoFocus]);
  return <div ref={box} data-field={field.name} className="dl-input">{field.type === 'name' ? <NameInput {...props} /> : field.type === 'address' ? <AddressInput {...props} /> : field.type === 'location' ? <PlaceInput {...props} /> : <OneInput {...props} />}</div>;
}

/** What the lookup's filter compares with; the server reads what this form doesn't hold from the record itself. */
function sourcesOf(describe: DescribeView, field: FieldDef, values: RecordValues): RecordValues | undefined {
  if (!field.lookupFilter) return undefined;
  return Object.fromEntries(filterSources(field.lookupFilter, describe.fields).flatMap((name) => { const value = values[name]; return value === undefined ? [] : [[name, value]]; }));
}

function OneInput({ describe, field, draft, required, recordId, hideLabel, timeZone, label = field.label }: FieldInputProps) {
  const value = draft.values[field.name] ?? null;
  const set = (v: Value): void => draft.set(field.name, v);
  const flag = (problem: string | null): void => draft.flag(field.name, problem);
  const base: FieldProps = { label, hideLabel, required: required || field.required === true, helpText: field.helpText ?? undefined, error: draft.errors.fields[field.name] ?? null };
  const text = value === null ? '' : String(value);
  const type = typeOf(field);
  switch (type) {
    case 'boolean': return <Checkbox {...base} required={false} checked={value === true} onChange={set} labelPosition="above" />;
    case 'date': return <DatePicker {...base} value={text || null} onChange={set} onProblem={flag} />;
    case 'datetime': return <DateTimeInput {...base} value={text || null} onChange={set} timeZone={timeZone} onProblem={flag} />;
    case 'time': return <TimePicker {...base} value={text || null} onChange={set} onProblem={flag} />;
    case 'currency': case 'percent': case 'double': case 'int':
      return <Input {...base} type={type === 'currency' ? 'currency' : type === 'percent' ? 'percent' : 'number'} value={typeof value === 'number' ? value : null} onChange={set} onProblem={flag} scale={type === 'int' ? 0 : field.scale ?? (type === 'double' ? null : undefined)} />;
    case 'picklist': return <Picklist {...base} describe={describe} field={field} draft={draft} />;
    case 'multipicklist': return <MultiPicklist {...base} describe={describe} field={field} draft={draft} />;
    case 'reference': return <RecordLookup {...base} pickKind mayCreate object={describe.name} field={field} value={text || null} name={draft.names[field.name] ?? text} recordId={recordId} sources={sourcesOf(describe, field, draft.values)} onChange={(id, name) => draft.set(field.name, id, name)} onProblem={flag} />;
    case 'textarea': case 'longtextarea': return <Textarea {...base} value={text} onChange={set} maxLength={field.length} rows={type === 'longtextarea' ? 5 : 3} />;
    case 'richtext': return <RichTextEditor {...base} value={text} onChange={set} />;
    case 'phone': case 'email': case 'url': return <Input {...base} type={type} value={text} onChange={set} maxLength={field.length} />;
    default: return <Input {...base} value={text} onChange={set} maxLength={field.length} />;
  }
}

function NameInput({ describe, draft, required, field, autoFocus }: FieldInputProps) {
  const parts = partsOfField(field).flatMap((p) => fieldNamed(describe, p) ?? []);
  return (
    <fieldset className="dl-compound"><legend>{(required || field.required) && <abbr className="slds-required" title="required">* </abbr>}{field.label}</legend>
      {parts.map((p, i) => <OneInput key={p.name} describe={describe} field={p} draft={draft} autoFocus={autoFocus && i === 0} required={p.name === 'LastName' && (required || p.required)} />)}
    </fieldset>
  );
}

function PlaceInput({ describe, draft, required, field }: FieldInputProps) {
  const needed = required || field.required;
  return (
    <fieldset className="dl-compound"><legend>{needed && <abbr className="slds-required" title="required">* </abbr>}{field.label}</legend>
      <div className="dl-pair">{partsOfField(field).map((p, i) => { const part = fieldNamed(describe, p); return part && <OneInput key={p} describe={describe} field={part} draft={draft} required={needed} label={i ? 'Longitude' : 'Latitude'} />; })}</div>
    </fieldset>
  );
}

/** Whose states are offered while no country is chosen. */
const HOME = 'United States';
function AddressInput({ describe, field, draft }: FieldInputProps) {
  const [street, city, state, code, country] = partsOfField(field).map((p) => fieldNamed(describe, p));
  const crm = useCrm();
  const lists = useLoad('address lists', () => crm.addressLists()).data;
  const one = (f: FieldDef | undefined) => f && <OneInput describe={describe} field={f} draft={draft} />;
  /** The lists of states and countries. What a record already holds stays, also when it is in neither. */
  const chosen = (f: FieldDef | undefined, names: readonly string[]) => {
    if (!f || !names.length) return one(f);
    const value = String(draft.values[f.name] ?? '') || null;
    const options = (value && !names.includes(value) ? [...names, value] : names).map((name) => ({ value: name, label: name }));
    return <Combobox label={f.label} searchable noneOption options={options} value={value} onChange={(v) => draft.set(f.name, v)} error={draft.errors.fields[f.name] ?? null} />;
  };
  const inCountry = String((country && draft.values[country.name]) || HOME);
  return (
    <fieldset className="dl-compound dl-compound_address"><legend>{field.label}</legend>
      {street && <Textarea label={street.label} rows={2} value={String(draft.values[street.name] ?? '')} onChange={(v) => draft.set(street.name, v)} error={draft.errors.fields[street.name] ?? null} />}
      <div className="dl-pair">{one(city)}{chosen(state, (lists?.states ?? []).filter((s) => s.country === inCountry).map((s) => s.name))}</div>
      <div className="dl-pair">{one(code)}{chosen(country, lists?.countries ?? [])}</div>
    </fieldset>
  );
}
