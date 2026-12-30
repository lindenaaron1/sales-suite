import { Checkbox, Input } from '../../../ui';
import type { FieldDef } from '../../engine';
import { inputOf, inputText, setInput } from '../model/screens';
import { FieldInput, ObjectInput, useObject } from '../panels/fields';
import { ValueInput } from '../resources/ValueInput';
import type { ComponentPropertiesProps } from './ComponentProperties';

const isLookupField = (f: FieldDef): boolean => (f.referenceTo?.length ?? 0) > 0;

/** The settings of a Lookup: it offers the records that one lookup field of one object can hold. */
export function LookupSettings({ field, disabled, onChange }: ComponentPropertiesProps) {
  const name = inputText(field, 'objectApiName');
  const object = useObject(name);
  const words = (value: string) => (value ? { stringValue: value } : undefined);
  const tick = (input: string, label: string) => <Checkbox label={label} disabled={disabled} checked={inputOf(field, input)?.['booleanValue'] === true} onChange={(v) => onChange(setInput(field, input, v ? { booleanValue: true } : undefined))} />;
  return (
    <>
      <Input label="Label" required disabled={disabled} value={inputText(field, 'label')} onChange={(v) => onChange(setInput(field, 'label', words(v)), 'label')} />
      <ObjectInput value={name} disabled={disabled} onChange={(v) => onChange(setInput(setInput(field, 'objectApiName', words(v)), 'fieldApiName', undefined))} />
      {object ? <FieldInput object={object} value={inputText(field, 'fieldApiName')} disabled={disabled} only={isLookupField} onChange={(v) => onChange(setInput(field, 'fieldApiName', words(v)))} /> : null}
      <p className="lb-weak">The person finds a record that this field can hold. The automation gets its Record ID and Record Name.</p>
      {tick('required', 'Require')}
      <ValueInput label="Default Record ID" disabled={disabled} value={inputOf(field, 'recordId')} onChange={(v) => onChange(setInput(field, 'recordId', v))} />
      {tick('disabled', 'Disabled')}
    </>
  );
}
