import { Checkbox, Combobox, Input, RadioGroup, Textarea } from '../../../ui';
import { apiNameFrom } from '../../designs/names';
import type { ObjectDef } from '../../engine';
import type { OpenDesign } from '../../api/client';
import { useApi, useDesigns } from '../../frame/context';
import { FormulaEditor } from '../formula/FormulaEditor';
import { useObjectLabels } from '../shared';
import type { FieldDraft, Problems } from './draft';
import { LookupFilterPart } from './LookupFilterPart';
import { meaningsOf, PicklistLines, PicklistValues, ValuesFrom, type Meaning, type ValueLock } from './PicklistValues';
import { checkTypeOf, hasDefault, isNumeric, isPicklist, mayBeExternal, mayBeRequired, mayBeUnique, type FieldKind } from './types';

export interface DetailInputsProps {
  readonly draft: FieldDraft;
  readonly change: (more: Partial<FieldDraft>) => void;
  readonly problems: Problems;
  readonly object: ObjectDef;
  /** `new` follows the wizard; `edit` keeps the name and shows picklist values one by one. */
  readonly mode: 'new' | 'edit';
  /** A standard field: only its words, its values and its lookup filter can change. */
  readonly standard?: boolean;
  /** Picklist values that are saved already. */
  readonly saved?: ReadonlySet<string>;
  readonly locks?: OpenDesign['lockedParts'];
}

const MASKS = [
  { value: 'all', label: 'Mask All Characters' }, { value: 'lastFour', label: 'Last Four Characters Clear' }, { value: 'creditCard', label: 'Credit Card Number' }, { value: 'nino', label: 'National Insurance Number' },
  { value: 'ssn', label: 'Social Security Number' }, { value: 'sin', label: 'Social Insurance Number' },
];

/** Step "Enter the details", and the same boxes on the Edit page. */
export function DetailInputs({ draft: d, change, problems, object, mode, standard = false, saved, locks }: DetailInputsProps) {
  const { kind } = d;
  const text = (key: 'length' | 'digits' | 'scale' | 'visibleLines' | 'startingNumber', label: string, more: { readonly hint?: string; readonly helpText?: string } = {}) => (
    <Input label={label} required className="ob-short" value={d[key]} error={problems[key] ?? null} onChange={(v) => change({ [key]: v } as Partial<FieldDraft>)} {...more} />
  );
  const setLabel = (label: string): void => change({ label, ...(mode === 'new' && (d.name === '' || d.name === apiNameFrom(d.label).slice(0, 40)) && { name: apiNameFrom(label).slice(0, 40) }) });
  return (
    <div className="lb-form ob-details">
      <Input label="Field Label" required autoFocus maxLength={standard ? 80 : 40} value={d.label} error={problems.label ?? null} onChange={setLabel} />
      {isPicklist(kind) ? <PicklistPart draft={d} change={change} problems={problems} mode={mode} saved={saved} locks={locks} field={`${object.name}.${d.name}${standard ? '' : '__c'}`} means={standard ? meaningsOf(object.name, d.name) : []} /> : null}
      {standard ? null : (
        <>
          {isNumeric(kind) ? <div className="ob-pair">{text('digits', 'Length', { hint: 'Number of digits to the left of the decimal point' })}{text('scale', 'Decimal Places', { hint: 'Number of digits to the right of the decimal point' })}</div> : null}
          {kind === 'Location' ? text('scale', 'Decimal Places', { hint: 'Number of digits to the right of the decimal point' }) : null}
          {kind === 'Text' ? text('length', 'Length', { hint: '255 characters at most' }) : null}
          {kind === 'EncryptedText' ? text('length', 'Length', { hint: '175 characters at most' }) : null}
          {kind === 'LongTextArea' || kind === 'Html' ? text('length', 'Length', { hint: '131,072 characters at most' }) : null}
          {kind === 'LongTextArea' || kind === 'Html' || kind === 'MultiselectPicklist' ? text('visibleLines', '# Visible Lines') : null}
          {kind === 'AutoNumber' ? (
            <>
              <Input label="Display Format" required maxLength={30} hint="Example: A-{0000}. {YYYY}, {MM} and {DD} give the date." value={d.displayFormat} error={problems.displayFormat ?? null} onChange={(displayFormat) => change({ displayFormat })} />
              {mode === 'new' ? text('startingNumber', 'Starting Number') : null}
            </>
          ) : null}
          {kind === 'EncryptedText' ? <div className="ob-pair"><Combobox label="Mask Type" required options={MASKS} value={d.maskType} onChange={(maskType) => maskType && change({ maskType })} /><Combobox label="Mask Character" required options={[{ value: 'asterisk', label: '*' }, { value: 'X', label: 'X' }]} value={d.maskChar} onChange={(c) => change({ maskChar: c === 'X' ? 'X' : 'asterisk' })} /></div> : null}
          <Input label="Field Name" required maxLength={40} disabled={mode === 'edit'} hint={`API name: ${d.name || '…'}__c`} value={d.name} error={problems.name ?? null} onChange={(name) => change({ name })} />
          {kind === 'Lookup' ? <LookupPart draft={d} change={change} problems={problems} object={object} /> : null}
          {kind === 'Checkbox' ? <RadioGroup label="Default Value" value={d.defaultValue === 'true' ? 'true' : 'false'} options={[{ value: 'true', label: 'Checked' }, { value: 'false', label: 'Unchecked' }]} onChange={(defaultValue) => change({ defaultValue })} /> : null}
        </>
      )}
      <Textarea label="Description" maxLength={1000} value={d.description} onChange={(description) => change({ description })} />
      <Textarea label="Help Text" maxLength={510} helpText="This text shows beside the field when the pointer is on its Info icon." error={problems.helpText ?? null} value={d.helpText} onChange={(helpText) => change({ helpText })} />
      {mayBeRequired(kind) ? <Checkbox label="Always require a value in this field in order to save a record" checked={d.required} onChange={(required) => change({ required, ...(kind === 'Lookup' && required && d.whenDeleted === 'SetNull' && { whenDeleted: 'Restrict' as const }) })} /> : null}
      {standard ? null : (
        <>
          {mayBeUnique(kind) ? <Checkbox label="Do not allow duplicate values" checked={d.unique} onChange={(unique) => change({ unique })} /> : null}
          {kind === 'Text' && d.unique ? (
            <RadioGroup label="Duplicate values" hideLabel value={d.caseSensitive ? 'yes' : 'no'} onChange={(v) => change({ caseSensitive: v === 'yes' })}
              options={[{ value: 'no', label: 'Treat "ABC" and "abc" as duplicate values (case insensitive)' }, { value: 'yes', label: 'Treat "ABC" and "abc" as different values (case sensitive)' }]} />
          ) : null}
          {mayBeExternal(kind) ? <Checkbox label="Set this field as the unique record identifier from an external system" checked={d.externalId} onChange={(externalId) => change({ externalId })} /> : null}
          {hasDefault(kind) ? (
            <FormulaEditor label="Default Value" kind="defaultValue" object={object.name} resultType={checkTypeOf(kind)} rows={3} error={problems.defaultValue ?? null} value={d.defaultValue} onChange={(defaultValue) => change({ defaultValue })} />
          ) : null}
        </>
      )}
      {kind === 'Lookup' && d.mayFilter && d.relatedTo ? <LookupFilterPart filter={d.lookupFilter} object={object.name} target={d.relatedTo} error={problems.lookupFilter ?? null} onChange={(lookupFilter) => change({ lookupFilter })} /> : null}
    </div>
  );
}

type PartProps = Pick<DetailInputsProps, 'draft' | 'change' | 'problems'>;

/**
 * Why all values are fixed, and which single ones are, from paths like `valueSet.valueSetDefinition.value[valueName=Closed]`. With `.valueName`
 * behind it only the API name is fixed: the value stays, and its label can change.
 */
export function valueLocks(locks: DetailInputsProps['locks'] = []): { readonly all: string | null; readonly one: ReadonlyMap<string, ValueLock> } {
  const at = 'valueSet.valueSetDefinition.value';
  const one = new Map<string, ValueLock>();
  for (const { path, reason } of locks) {
    const [, name, part] = (path.startsWith(at) && /^\[valueName=([^\]]+)\](.*)$/.exec(path.slice(at.length))) || [];
    if (name && !one.get(name)?.whole) one.set(name, { reason, whole: part === '' });
  }
  return { all: locks.find((l) => at === l.path || at.startsWith(`${l.path}.`))?.reason ?? null, one };
}

function PicklistPart({ draft: d, change, problems, mode, saved, locks, field, means }: PartProps & Pick<DetailInputsProps, 'mode' | 'saved' | 'locks'> & { readonly field: string; readonly means: readonly Meaning[] }) {
  const api = useApi();
  const fixed = valueLocks(locks);
  const sets = useDesigns('globalValueSet').data ?? [];
  const values = { rows: d.values, sorted: d.sorted, error: problems.values ?? null, onChange: (rows: FieldDraft['values']) => change({ values: rows }), onSorted: (sorted: boolean) => change({ sorted }) };
  return (
    <>
      {mode === 'new' ? <ValuesFrom value={d.valuesFrom} onChange={(valuesFrom) => change({ valuesFrom })} /> : null}
      {d.valuesFrom === 'global' ? (
        <Combobox label="Global Value Set" required disabled={mode === 'edit'} options={sets.map((s) => ({ value: s.name, label: s.label }))} value={d.globalSet} error={problems.globalSet ?? null} onChange={(globalSet) => change({ globalSet })} />
      ) : mode === 'new' ? <PicklistLines {...values} /> : <PicklistValues {...values} saved={saved} means={means} disabled={fixed.all !== null} why={fixed.all} locks={fixed.one} usesOf={(value) => api.uses({ kind: 'field', name: field }, value)} />}
      <Checkbox label="Restrict picklist to the values defined in the value set" disabled={d.valuesFrom === 'global' || fixed.all !== null} checked={d.restricted || d.valuesFrom === 'global'} onChange={(restricted) => change({ restricted })} />
    </>
  );
}

function LookupPart({ draft: d, change, problems, object }: PartProps & { readonly object: ObjectDef }) {
  const labelOf = useObjectLabels();
  return (
    <>
      <Input label="Child Relationship Name" required maxLength={40} hint={`What formulas and lists call the ${object.labelPlural} of one ${d.relatedTo ? labelOf(d.relatedTo) : 'record'}.`} value={d.relationshipName} error={problems.relationshipName ?? null} onChange={(relationshipName) => change({ relationshipName })} />
      <RadioGroup label="What to do if the lookup record is deleted?" required value={d.whenDeleted} error={problems.whenDeleted ?? null} onChange={(whenDeleted) => change({ whenDeleted })}
        options={[
          { value: 'SetNull', label: 'Clear the value of this field. You can\'t choose this option if you make this field required.', disabled: d.required },
          { value: 'Restrict', label: 'Don\'t allow deletion of the lookup record that\'s part of a lookup relationship.' },
          ...(d.whenDeleted === 'Cascade' ? [{ value: 'Cascade' as const, label: 'Delete this record also.' }] : []),
        ]} />
    </>
  );
}

/** What a type change starts with: the words stay, the sizes are the new type's. */
export const keptWords = (d: FieldDraft, kind: FieldKind, start: FieldDraft): FieldDraft => ({
  ...start, kind, label: d.label, name: d.name, description: d.description, helpText: d.helpText, required: mayBeRequired(kind) && d.required, unique: mayBeUnique(kind) && d.unique,
  externalId: mayBeExternal(kind) && d.externalId, ...(isPicklist(kind) && isPicklist(d.kind) && { values: d.values, valuesFrom: d.valuesFrom, globalSet: d.globalSet, restricted: d.restricted, sorted: d.sorted }),
  ...(isNumeric(kind) && isNumeric(d.kind) && { digits: d.digits, scale: d.scale }), ...(kind === 'Text' && { length: '255' }),
});
