import { useState } from 'react';
import { Accordion, Button, Checkbox, cleanHtml, Combobox, InlineAlert, Input, RadioGroup, Textarea } from '../../../ui';
import type { JsonObject } from '../../engine';
import { RichTextInput } from '../../pages/editor/RichTextInput';
import { useEditor } from '../editor/context';
import { componentInputs, type FlowScope } from '../model/scope';
import { freeName, isObject, nameOf, namesIn, objects, patch, put, text } from '../model/body';
import { CHOICE_TYPES, INPUT_TYPES, isLookup, isPart, screenToolOf, visibilityOf } from '../model/screens';
import { dataTypeLabel, readValue } from '../model/values';
import { Conditions, Rows } from '../panels/Conditions';
import { ApiName } from '../panels/Names';
import { InputList } from '../panels/Outside';
import { FormulaBox } from '../resources/FormulaBox';
import { fits, ReferenceInput, ValueInput } from '../resources/ValueInput';
import { LookupSettings } from './LookupSettings';
import { PartSettings } from './PartSettings';

export interface ComponentPropertiesProps {
  readonly field: JsonObject;
  readonly disabled: boolean;
  readonly onChange: (field: JsonObject, key?: string) => void;
}

const DATA: Readonly<Record<string, 'string' | 'double' | 'boolean' | 'date' | 'datetime'>> = { Number: 'double', Currency: 'double', Boolean: 'boolean', Date: 'date', DateTime: 'datetime' };
const YES_NO = { type: 'boolean', collection: false } as const;

/** The right side of the screen editor: the settings of the chosen component. */
export function ComponentProperties({ field, disabled, onChange }: ComponentPropertiesProps) {
  const [open, setOpen] = useState<string[]>(['component', 'visibility', 'validation']);
  const type = text(field['fieldType']);
  const tool = screenToolOf(field);
  if (!tool && type !== 'Region') {
    return <div className="lb-form"><InlineAlert variant="info">The component {nameOf(field)} ({type}) can't be changed here. It is kept as it is.</InlineAlert></div>;
  }
  const parts = { field, disabled, onChange };
  const sections = [
    { id: 'component', label: tool?.label ?? 'Column', content: <Main {...parts} /> },
    ...(INPUT_TYPES.has(type) || isPart(field) ? [{ id: 'validation', label: 'Validate Input', content: <Validation {...parts} /> }] : []),
    ...(type === 'Region' ? [] : [{ id: 'visibility', label: 'Set Component Visibility', content: <Visibility {...parts} /> }]),
    ...(field['inputsOnNextNavToAssocScrn'] !== undefined || INPUT_TYPES.has(type) ? [{ id: 'revisit', label: 'When Revisited Screen Values', content: <Revisit {...parts} /> }] : []),
  ];
  return <Accordion multiple sections={sections} open={open} onChange={setOpen} />;
}

function Main({ field, disabled, onChange }: ComponentPropertiesProps) {
  const type = text(field['fieldType']);
  const own = <ApiName name={nameOf(field)} label="API Name" disabled={disabled} />;
  if (type === 'DisplayText') return <div className="lb-form">{own}<DisplayText field={field} disabled={disabled} onChange={onChange} /></div>;
  if (type === 'RegionContainer') return <div className="lb-form">{own}<SectionSettings field={field} disabled={disabled} onChange={onChange} /></div>;
  if (isLookup(field)) return <div className="lb-form">{own}<LookupSettings field={field} disabled={disabled} onChange={onChange} /></div>;
  if (isPart(field)) return <div className="lb-form">{own}<PartSettings field={field} disabled={disabled} onChange={onChange} /></div>;
  if (type === 'ComponentInstance') {
    const about = componentInputs(text(field['extensionName']));
    return <div className="lb-form">{own}<InputList parameters={(about?.inputs ?? []).map((i) => ({ ...i, type: { type: 'string', collection: false } }))} items={objects(field['inputParameters'])} disabled={disabled} onChange={(v) => onChange({ ...field, inputParameters: [...v] })} /></div>;
  }
  const data = text(field['dataType']);
  const choices = CHOICE_TYPES.has(type);
  return (
    <div className="lb-form">
      <Input label="Label" required disabled={disabled} value={text(field['fieldText'])} onChange={(v) => onChange({ ...field, fieldText: v }, 'label')} />
      {own}
      {data === 'Boolean' ? null : <Checkbox label="Require" disabled={disabled} checked={field['isRequired'] === true} onChange={(v) => onChange({ ...field, isRequired: v })} />}
      {data ? <p className="lb-weak">Data Type: {dataTypeLabel(data)}</p> : null}
      {data === 'Number' || data === 'Currency' ? <Input type="number" label="Decimal Places" min={0} max={17} disabled={disabled} value={typeof field['scale'] === 'number' ? field['scale'] : null} onChange={(v) => onChange(put(field, 'scale', v ?? undefined), 'scale')} /> : null}
      {choices ? <Choices field={field} disabled={disabled} onChange={onChange} /> : null}
      <Default field={field} disabled={disabled} onChange={onChange} />
      <ValueInput label="Read Only" type={YES_NO} disabled={disabled} value={field['isReadOnly']} onChange={(v) => onChange(put(field, 'isReadOnly', v))} />
      <ValueInput label="Disabled" type={YES_NO} disabled={disabled} value={field['isDisabled']} onChange={(v) => onChange(put(field, 'isDisabled', v))} />
      <Textarea label="Help Text" rows={3} disabled={disabled} value={text(field['helpText'])} onChange={(v) => onChange(put(field, 'helpText', v || undefined), 'help')} />
    </div>
  );
}

function DisplayText({ field, disabled, onChange }: ComponentPropertiesProps) {
  const value = text(field['fieldText']);
  // The editor writes its text the browser's way when it is only clicked. That is no change.
  const change = (html: string): void => { if (html !== cleanHtml(value, { pictures: 'any' })) onChange({ ...field, fieldText: html }, 'text'); };
  const insert = (path: string): void => { if (path) onChange({ ...field, fieldText: /<\/p>$/.test(value) ? value.replace(/<\/p>$/, `{!${path}}</p>`) : `${value}{!${path}}` }); };
  return (
    <>
      {disabled ? null : <ReferenceInput label="Insert a resource" hideLabel placeholder="Insert a resource..." value="" onChange={insert} hint="It goes to the end of the text." />}
      <RichTextInput label="Text" disabled={disabled} value={value} onChange={change} />
    </>
  );
}

const choiceText = (scope: FlowScope, name: string): string => { const r = scope.program.resources.get(name); return r?.kind === 'choices' ? r.node.choiceText : name; };

function Choices({ field, disabled, onChange }: ComponentPropertiesProps) {
  const { scope, newResource } = useEditor();
  const chosen = Array.isArray(field['choiceReferences']) ? field['choiceReferences'].map(String) : [];
  const all = scope.picks.filter((p) => ['choices', 'dynamicChoiceSets'].includes(scope.program.resources.get(p.path)?.kind ?? ''));
  const words = (name: string): string => { const shown = choiceText(scope, name); return shown === name ? name : `${shown} (${name})`; };
  const set = (next: readonly string[]): void => {
    const start = text(field['defaultSelectedChoiceReference']);
    onChange(patch(field, { choiceReferences: [...next], defaultSelectedChoiceReference: next.includes(start) ? start : undefined }));
  };
  return (
    <div role="group" aria-label="Choices">
      <span className="slds-form-element__label"><abbr className="slds-required">*</abbr>Choices</span>
      <Rows items={chosen} disabled={disabled} what="Choice" addLabel="Add Choice" onAdd={() => set([...chosen, ''])} onRemove={(i) => set(chosen.filter((_, n) => n !== i))}
        render={(name, i) => <Combobox label="Choice" hideLabel required searchable disabled={disabled} value={name || null} options={all.filter((p) => p.path === name || !chosen.includes(p.path)).map((p) => ({ value: p.path, label: words(p.path) }))} onChange={(v) => v && set(chosen.map((c, n) => (n === i ? v : c)))} />} />
      <Button variant="base" disabled={disabled} onClick={() => newResource((name) => set([...chosen.filter(Boolean), name]))}>New Choice Resource</Button>
    </div>
  );
}

function Default({ field, disabled, onChange }: ComponentPropertiesProps) {
  const { scope } = useEditor();
  const chosen = Array.isArray(field['choiceReferences']) ? field['choiceReferences'].map(String).filter((c) => scope.isChoice(c)) : [];
  const type = { type: DATA[text(field['dataType'])] ?? 'string', collection: false } as const;
  if (CHOICE_TYPES.has(text(field['fieldType'])) && chosen.length && readValue(field['defaultValue']).kind === 'blank') {
    return <Combobox label="Default Value" noneOption disabled={disabled} value={text(field['defaultSelectedChoiceReference']) || null} options={chosen.map((c) => ({ value: c, label: choiceText(scope, c) }))} onChange={(v) => onChange(put(field, 'defaultSelectedChoiceReference', v || undefined))} />;
  }
  return <ValueInput label="Default Value" type={type} accepts={fits(type)} disabled={disabled} value={field['defaultValue']} onChange={(v) => onChange(put(field, 'defaultValue', v))} />;
}

function SectionSettings({ field, disabled, onChange }: ComponentPropertiesProps) {
  const { body } = useEditor();
  const columns = objects(field['fields']);
  const header = field['regionContainerType'] !== 'SectionWithoutHeader';
  const setColumns = (count: number): void => {
    const taken = new Set(namesIn(body));
    const width = { name: 'width', value: { stringValue: String(12 / count) } };
    const kept = columns.slice(0, count);
    // What stood in a column that goes moves to the last one that stays.
    const moved = columns.slice(count).flatMap((c) => objects(c['fields']));
    const next = Array.from({ length: count }, (_, i): JsonObject => {
      const old = kept[i];
      const name = old ? nameOf(old) : freeName(taken, `${nameOf(field)}_Column${i + 1}`);
      taken.add(name.toLowerCase());
      const inside = [...objects(old?.['fields']), ...(i === count - 1 ? moved : [])];
      return { fieldType: 'Region', isRequired: false, ...old, name, inputParameters: [...objects(old?.['inputParameters']).filter((p) => nameOf(p) !== 'width'), width], fields: inside };
    });
    onChange({ ...field, fields: next });
  };
  return (
    <>
      <Checkbox label="Include Header" disabled={disabled} checked={header} onChange={(v) => onChange(patch(field, { regionContainerType: v ? 'SectionWithHeader' : 'SectionWithoutHeader', fieldText: v ? text(field['fieldText']) || 'Section' : undefined }))} />
      {header ? <Input label="Label" required disabled={disabled} value={text(field['fieldText'])} onChange={(v) => onChange({ ...field, fieldText: v }, 'label')} /> : null}
      <Combobox label="Columns" disabled={disabled} options={['1', '2', '3', '4'].map((v) => ({ value: v, label: v }))} value={String(columns.length || 1)} onChange={(v) => v && Number(v) !== columns.length && setColumns(Number(v))} />
    </>
  );
}

function Visibility({ field, disabled, onChange }: ComponentPropertiesProps) {
  const rule = visibilityOf(field);
  return (
    <div className="lb-form">
      <RadioGroup label="When to Display Component" disabled={disabled} value={rule ? 'when' : 'always'} options={[{ value: 'always', label: 'Always' }, { value: 'when', label: 'When conditions are met' }]}
        onChange={(v) => onChange(put(field, 'visibilityRule', v === 'when' ? { conditionLogic: 'and', conditions: [{ leftValueReference: '', operator: 'EqualTo' }] } : undefined))} />
      {rule ? <Conditions holder={rule} label="When to Display Component: Conditions" disabled={disabled} onChange={(next, key) => onChange({ ...field, visibilityRule: next }, key)} /> : null}
    </div>
  );
}

function Validation({ field, disabled, onChange }: ComponentPropertiesProps) {
  const rule = isObject(field['validationRule']) ? field['validationRule'] : null;
  if (!rule) return <Button disabled={disabled} onClick={() => onChange({ ...field, validationRule: { errorMessage: '', formulaExpression: '' } })}>Add Validation</Button>;
  return (
    <div className="lb-form">
      <Textarea label="Error Message" required rows={2} disabled={disabled} value={text(rule['errorMessage'])} onChange={(v) => onChange({ ...field, validationRule: { ...rule, errorMessage: v } }, 'message')} />
      <FormulaBox label="Formula" required dataType="Boolean" disabled={disabled} value={text(rule['formulaExpression'])} onChange={(v) => onChange({ ...field, validationRule: { ...rule, formulaExpression: v } }, 'formula')} />
      <p className="lb-weak">The error message shows when the formula evaluates to false.</p>
      <div><Button variant="text-destructive" disabled={disabled} onClick={() => onChange(put(field, 'validationRule', undefined))}>Remove Validation</Button></div>
    </div>
  );
}

function Revisit({ field, disabled, onChange }: ComponentPropertiesProps) {
  return (
    <RadioGroup label="When Revisited Screen Values" hideLabel disabled={disabled} value={field['inputsOnNextNavToAssocScrn'] === 'ResetValues' ? 'ResetValues' : 'UseStoredValues'} onChange={(v) => onChange({ ...field, inputsOnNextNavToAssocScrn: v })}
      options={[{ value: 'UseStoredValues', label: 'Use values from when the user last visited this screen' }, { value: 'ResetValues', label: 'Refresh inputs to incorporate changes elsewhere in the automation' }]} />
  );
}
