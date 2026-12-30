import type { ReactNode } from 'react';
import { Checkbox, Combobox, Icon, Input, Spinner, type IconName } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import { ADDRESS_COMPONENT, ADDRESS_PARTS, headerOf, PHONE_COMPONENT, selectionMode, TABLE_COMPONENT, tableColumns, UPLOAD_COMPONENT, type SelectionMode, type TableColumn, type ValueType } from '../flow';
import { inputOf, inputText, screenToolOf, setInput } from '../model/screens';
import { Rows } from '../panels/Conditions';
import { FieldInput, useObject } from '../panels/fields';
import { fits, ReferenceInput, ValueInput } from '../resources/ValueInput';
import type { ComponentPropertiesProps } from './ComponentProperties';

const YES_NO: ValueType = { type: 'boolean', collection: false };
const NUMBER: ValueType = { type: 'int', collection: false };

/** The settings of Email, Phone, Address, File Upload and Data Table. */
export function PartSettings(props: ComponentPropertiesProps) {
  switch (props.field['extensionName']) {
    case ADDRESS_COMPONENT: return <AddressSettings {...props} />;
    case UPLOAD_COMPONENT: return <UploadSettings {...props} />;
    case TABLE_COMPONENT: return <TableSettings {...props} />;
    default: return <LineSettings {...props} />;
  }
}

/** The boxes that write one input each. */
function inputsOf({ field, disabled, onChange }: ComponentPropertiesProps) {
  const set = (name: string, value: JsonObject | undefined, key?: string): void => onChange(setInput(field, name, value), key);
  return {
    set,
    words: (name: string, label: string, more: { readonly required?: boolean; readonly hint?: string; readonly placeholder?: string } = {}) => (
      <Input label={label} disabled={disabled} {...more} value={inputText(field, name)} onChange={(v) => set(name, v ? { stringValue: v } : undefined, name)} />
    ),
    tick: (name: string, label: string) => <Checkbox label={label} disabled={disabled} checked={inputOf(field, name)?.['booleanValue'] === true} onChange={(v) => set(name, v ? { booleanValue: true } : undefined)} />,
    value: (name: string, label: string, type?: ValueType, hint?: string) => <ValueInput label={label} type={type} hint={hint} disabled={disabled} value={inputOf(field, name)} onChange={(v) => set(name, v)} />,
  };
}

function LineSettings(props: ComponentPropertiesProps) {
  const { words, tick, value } = inputsOf(props);
  return (
    <>
      {words('label', 'Label', { required: true })}
      {tick('required', 'Require')}
      {value('value', 'Default Value')}
      {words('placeholder', 'Placeholder Text')}
      {props.field['extensionName'] === PHONE_COMPONENT ? words('pattern', 'Pattern', { hint: 'A regular expression that the number must match, such as \\(\\d{3}\\) \\d{3}-\\d{4}. Without one the number isn\'t checked.' }) : null}
      {value('readonly', 'Read Only', YES_NO)}
      {value('disabled', 'Disabled', YES_NO)}
    </>
  );
}

function AddressSettings(props: ComponentPropertiesProps) {
  const { words, tick, value } = inputsOf(props);
  return (
    <>
      {words('addressLabel', 'Label', { required: true })}
      {tick('required', 'Require')}
      {ADDRESS_PARTS.map((p) => <div key={p.name}>{value(p.name, `Default ${p.label}`)}</div>)}
      {value('readonly', 'Read Only', YES_NO)}
      {value('disabled', 'Disabled', YES_NO)}
    </>
  );
}

function UploadSettings(props: ComponentPropertiesProps) {
  const { words, tick, value } = inputsOf(props);
  return (
    <>
      {words('label', 'File Upload Label', { required: true })}
      {words('accept', 'Accepted Formats', { placeholder: '.pdf, .docx, .png', hint: 'The file name endings, with commas between them. Blank for every kind of file.' })}
      {tick('multiple', 'Allow Multiple Files')}
      {value('recordId', 'Related Record ID', undefined, 'The files are attached to this record. The person needs access to it.')}
      {tick('required', 'Require')}
      {value('disabled', 'Disabled', YES_NO)}
    </>
  );
}

const MODES: readonly { readonly value: SelectionMode; readonly label: string }[] = [{ value: 'MULTI_SELECT', label: 'Multiple' }, { value: 'SINGLE_SELECT', label: 'Single' }, { value: 'NO_SELECTION', label: 'View Only' }];
type Field = Parameters<typeof tableColumns>[0];

function TableSettings(props: ComponentPropertiesProps) {
  const { field, disabled, onChange } = props;
  const { scope } = useEditor();
  const { words, tick, value, set } = inputsOf(props);
  const source = String(inputOf(field, 'tableData')?.['elementReference'] ?? '');
  const name = source ? scope.typeOf(source).object ?? '' : '';
  const mode = selectionMode(field as unknown as Field);
  const setMode = (next: SelectionMode): void => {
    // How many rows, and which, are asked anew: they mean something else in another mode.
    const cleared = ['minRowSelection', 'maxRowSelection', 'required', 'preSelectedRows'].reduce((f, input) => setInput(f, input, undefined), field);
    onChange(setInput(cleared, 'selectionMode', { stringValue: next }));
  };
  const setSource = (path: string): void => {
    const kept = path && scope.typeOf(path).object === name ? field : ['columns', 'preSelectedRows'].reduce((f, input) => setInput(f, input, undefined), field);
    onChange(setInput(kept, 'tableData', path ? { elementReference: path } : undefined));
  };
  return (
    <>
      {words('label', 'Label', { required: true })}
      {tick('shouldDisplayLabel', 'Use Label as the table title')}
      <ReferenceInput label="Source Collection" required disabled={disabled} value={source} accepts={(t) => t.type === 'record' && t.collection} onChange={setSource} />
      {tick('isShowSearchBar', 'Show search bar')}
      <Combobox label="Row Selection Mode" disabled={disabled} options={MODES} value={mode} onChange={(v) => { if (v && v !== mode) setMode(v as SelectionMode); }} />
      {mode === 'MULTI_SELECT' ? <>{value('minRowSelection', 'Minimum Selection', NUMBER)}{value('maxRowSelection', 'Maximum Selection', NUMBER)}</> : null}
      {mode === 'SINGLE_SELECT' ? tick('required', 'Require user to make a selection') : null}
      {mode === 'NO_SELECTION' ? null : (
        <ValueInput label="Default Selection" resourceOnly disabled={disabled} value={inputOf(field, 'preSelectedRows')} onChange={(v) => set('preSelectedRows', v)}
          accepts={fits({ type: 'record', collection: mode === 'MULTI_SELECT', ...(name && { object: name }) })} />
      )}
      {name ? <Columns {...props} object={name} /> : <p className="lb-weak">Choose a source collection to choose its columns.</p>}
    </>
  );
}

function Columns({ field, object: name, disabled, onChange }: ComponentPropertiesProps & { readonly object: string }) {
  const object = useObject(name);
  const columns = tableColumns(field as unknown as Field);
  const set = (next: readonly TableColumn[], key?: string): void => onChange(setInput(field, 'columns', next.length ? { stringValue: JSON.stringify(next.map((c, order) => ({ ...c, order }))) } : undefined), key);
  if (!object) return <Spinner size="small" />;
  const change = (i: number, next: Partial<TableColumn>, key?: string): void => set(columns.map((c, n) => (n === i ? { ...c, ...next } : c)), key);
  const labelOf = (field_: string): string | undefined => object.byName.get(field_.toLowerCase())?.label;
  const taken = new Set(columns.map((c) => c.apiName));
  return (
    <div role="group" aria-label="Configure Columns">
      <span className="slds-form-element__label"><abbr className="slds-required">*</abbr>Configure Columns</span>
      <Rows items={columns} disabled={disabled} what="Column" addLabel="Add Column" onRemove={(i) => set(columns.filter((_, n) => n !== i))}
        onAdd={() => set([...columns, { apiName: '', hasCustomHeaderLabel: false, customHeaderLabel: '', wrapText: true }])}
        render={(column, i) => (
          <>
            <FieldInput object={object} label="Source Field" value={column.apiName} disabled={disabled} only={(f) => !taken.has(f.name) && !['address', 'location'].includes(f.type)}
              onChange={(v) => change(i, { apiName: v, label: labelOf(v) ?? v, type: object.byName.get(v.toLowerCase())?.type ?? 'string' })} />
            <Input label="Column Label" disabled={disabled || !column.apiName} placeholder={labelOf(column.apiName)} value={column.hasCustomHeaderLabel ? column.customHeaderLabel ?? '' : ''} onChange={(v) => change(i, { hasCustomHeaderLabel: v !== '', customHeaderLabel: v }, `column ${i}`)} />
            <Checkbox label="Wrap text" disabled={disabled} checked={column.wrapText === true} onChange={(v) => change(i, { wrapText: v })} />
          </>
        )} />
    </div>
  );
}

/** What stands for the component on the screen's canvas, under its label. */
export function StillPart({ field }: { readonly field: JsonObject }): ReactNode {
  const { scope } = useEditor();
  const box = (words: string, icon?: IconName) => <span key={words} className="fb-still-box">{words ? <span className="lb-weak fb-still-words">{words}</span> : null}{icon ? <Icon name={icon} size="xx-small" /> : null}</span>;
  switch (field['extensionName']) {
    case ADDRESS_COMPONENT: return <div className="fb-still-lines">{ADDRESS_PARTS.map((p) => box(p.label))}</div>;
    case UPLOAD_COMPONENT: return <span className="fb-still-row"><span className="slds-button slds-button_neutral"><Icon name="utility:upload" size="xx-small" />Upload Files</span><span>Or drop files</span></span>;
    case TABLE_COMPONENT: {
      const source = String(inputOf(field, 'tableData')?.['elementReference'] ?? '');
      const object = source ? scope.catalog.find(scope.typeOf(source).object) : null;
      const columns = tableColumns(field as unknown as Field).filter((c) => c.apiName);
      if (!columns.length) return <p className="lb-weak">Choose a source collection and its columns.</p>;
      return <div className="fb-still-table">{columns.map((c) => <span key={c.apiName}>{headerOf(c, object?.byName.get(c.apiName.toLowerCase())?.label)}</span>)}</div>;
    }
    default: return box('', screenToolOf(field)?.icon);
  }
}
