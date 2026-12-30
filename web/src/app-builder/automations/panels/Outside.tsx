import { useMemo } from 'react';
import { Checkbox, Combobox, InlineAlert, RadioGroup } from '../../../ui';
import type { Json, JsonObject } from '../../engine';
import { useDesigns } from '../../frame/context';
import { useEditor, type NodeEdit } from '../editor/context';
import type { ValueType } from '../flow';
import { flowType, isObject, nameOf, objects, patch, put, putAt, startOf, text } from '../model/body';
import { actionsFor, variableType } from '../model/scope';
import { dataTypeLabel, readValue } from '../model/values';
import { MergeText } from '../resources/FormulaBox';
import { ReferenceInput, ValueInput } from '../resources/ValueInput';
import { Rows } from './Conditions';
import { FieldInput, useObject } from './fields';

interface Parameter { readonly name: string; readonly label: string; readonly type: ValueType | null; readonly required?: boolean; readonly note?: string }

interface InputListProps {
  readonly parameters: readonly Parameter[];
  readonly items: readonly JsonObject[];
  readonly disabled: boolean;
  /** `key`: as in `NodeEdit`. */
  readonly onChange: (items: readonly JsonObject[], key?: string) => void;
}
/** "Set Input Values": every input of an action, a subflow or a component, with a value or without. */
export function InputList({ parameters, items, disabled, onChange }: InputListProps) {
  const set = (name: string, value: JsonObject | undefined, key?: string): void => {
    const at = items.findIndex((i) => nameOf(i) === name);
    if (value === undefined) onChange(items.filter((_, i) => i !== at), key);
    else onChange(at < 0 ? [...items, { name, value }] : putAt(items, at, { ...items[at]!, value }), key);
  };
  const known = new Set(parameters.map((p) => p.name));
  return (
    <>
      {parameters.map((p) => {
        const value = items.find((i) => nameOf(i) === p.name)?.['value'];
        const given = readValue(value);
        // A resource in its place, such as a text template, stays one piece.
        if (p.type?.type === 'textarea' && !p.type.collection && (given.kind === 'blank' || given.kind === 'fixed')) {
          return <MergeText key={p.name} label={p.label} required={p.required} rows={5} disabled={disabled} value={given.kind === 'fixed' ? given.text : ''} onChange={(v) => set(p.name, v === '' ? undefined : { stringValue: v }, `input ${p.name}`)} />;
        }
        return <ValueInput key={p.name} label={p.label} required={p.required} hint={p.note} type={p.type} disabled={disabled} value={value} onChange={(v) => set(p.name, v)} />;
      })}
      {items.filter((i) => !known.has(nameOf(i))).map((i) => <ValueInput key={nameOf(i)} label={nameOf(i)} disabled value={i['value']} onChange={() => undefined} hint="This input is not known here any more. It is kept." />)}
    </>
  );
}

/** What comes back, put into variables by hand. */
function OutputList({ parameters, items, disabled, onChange }: InputListProps) {
  return (
    <Rows items={items} disabled={disabled} what="Output" addLabel="Add Output" onAdd={() => onChange([...items, { assignToReference: '', name: '' }])} onRemove={(i) => onChange(items.filter((_, n) => n !== i))}
      render={(o, i) => (
        <>
          <Combobox label="Output" required disabled={disabled} options={parameters.map((p) => ({ value: p.name, label: p.label }))} value={nameOf(o) || null} onChange={(v) => v && onChange(putAt(items, i, { ...o, name: v }))} />
          <ReferenceInput label="Store in" required writable disabled={disabled} value={text(o['assignToReference'])} onChange={(v) => onChange(putAt(items, i, { ...o, assignToReference: v }))} />
        </>
      )} />
  );
}

interface OutputsProps extends Pick<NodeEdit, 'node' | 'disabled' | 'change'> { readonly list: 'outputParameters' | 'outputAssignments'; readonly parameters: readonly Parameter[] }
function Outputs({ node, disabled, change, list, parameters }: OutputsProps) {
  const manual = node['storeOutputAutomatically'] !== true;
  return (
    <section className="fb-part lb-form">
      <h3>Store Output Values</h3>
      <Checkbox label="Manually assign variables" disabled={disabled} checked={manual} onChange={(v) => change(patch(node, { storeOutputAutomatically: !v, ...(v ? {} : { [list]: undefined }) }))} />
      {manual ? <OutputList parameters={parameters} items={objects(node[list])} disabled={disabled} onChange={(v) => change(put(node, list, v.length ? [...v] : undefined))} /> : <p className="lb-weak">Other elements can use what comes back.</p>}
    </section>
  );
}

export function ActionPanel({ node, disabled, change }: NodeEdit) {
  const { actions, body } = useEditor();
  const at = `${text(node['actionType'])}:${text(node['actionName'])}`;
  const action = actions.find((a) => `${a.type}:${a.name}` === at);
  const fitting = actionsFor(body, actions);
  const offered = action && !fitting.includes(action) ? [...fitting, action] : fitting;
  const typed = (p: (typeof actions)[number]['inputs'][number]): Parameter => ({ name: p.name, label: p.label, type: { type: p.type, collection: p.collection === true }, required: p.required, note: p.description });
  const choose = (id: string): void => {
    const next = actions.find((a) => `${a.type}:${a.name}` === id);
    if (next) change(patch(node, { actionName: next.name, actionType: next.type, nameSegment: undefined, inputParameters: [], outputParameters: undefined, storeOutputAutomatically: true }));
  };
  return (
    <>
      <section className="fb-part lb-form">
        <h3>Action</h3>
        <Combobox label="Action" required searchable placeholder="Search all actions..." disabled={disabled} value={action ? at : null} onChange={(v) => v && v !== at && choose(v)}
          options={offered.map((a) => ({ value: `${a.type}:${a.name}`, label: a.label, description: a.description, group: a.category }))} />
        {action?.description ? <p className="lb-weak">{action.description}</p> : null}
        {action || at === ':' ? null : <InlineAlert variant="warning">The action {text(node['actionName'])} isn't available here. Its settings are kept as they are.</InlineAlert>}
      </section>
      {action ? (
        <>
          <section className="fb-part lb-form"><h3>Set Input Values for the Selected Action</h3>{action.inputs.length ? null : <p className="lb-weak">This action has no inputs.</p>}
            <InputList parameters={action.inputs.map(typed)} items={objects(node['inputParameters'])} disabled={disabled} onChange={(v, key) => change({ ...node, inputParameters: [...v] }, key)} /></section>
          {action.outputs.length ? <Outputs node={node} disabled={disabled} change={change} list="outputParameters" parameters={action.outputs.map(typed)} /> : null}
        </>
      ) : null}
    </>
  );
}

export function SubflowPanel({ node, disabled, change }: NodeEdit) {
  const { name, body } = useEditor();
  const flows = useDesigns<JsonObject>('flow');
  const chosen = text(node['flowName']);
  const found = flows.data?.find((f) => f.name === chosen);
  const own = flowType(body);
  // Screens only run inside a screen flow, and what a record or a time starts can't be called.
  const usable = useMemo(() => (flows.data ?? []).filter((f) => f.name !== name && (f.name === chosen || (f.activeVersion !== null && (flowType(f.body) === 'autolaunched' || (own === 'screen' && flowType(f.body) === 'screen'))))), [flows.data, name, chosen, own]);
  const variables = objects(found?.body['variables']);
  const asParameter = (v: JsonObject): Parameter => ({ name: nameOf(v), label: nameOf(v), type: variableType(v), note: text(v['description']) || dataTypeLabel(text(v['dataType'])) });
  const outputs = variables.filter((v) => v['isOutput'] === true).map(asParameter);
  return (
    <>
      <section className="fb-part lb-form">
        <h3>Subflow</h3>
        <Combobox label="Automation" required searchable placeholder="Search all automations..." disabled={disabled} value={chosen || null} options={[...usable.map((f) => ({ value: f.name, label: f.label, description: f.name })), ...(chosen && !found ? [{ value: chosen, label: chosen }] : [])]}
          onChange={(v) => v && v !== chosen && change(patch(node, { flowName: v, inputAssignments: undefined, outputAssignments: undefined }))} />
        {chosen && found && found.activeVersion === null ? <InlineAlert variant="warning">{found.label} is not active. Activate it before this automation uses it.</InlineAlert> : null}
      </section>
      {found ? (
        <section className="fb-part lb-form">
          <h3>Set Input Values</h3>
          {variables.some((v) => v['isInput'] === true) ? null : <p className="lb-weak">This automation has no input variables.</p>}
          <InputList parameters={variables.filter((v) => v['isInput'] === true).map(asParameter)} items={objects(node['inputAssignments'])} disabled={disabled} onChange={(v) => change(put(node, 'inputAssignments', v.length ? [...v] : undefined))} />
        </section>
      ) : null}
      {outputs.length ? <Outputs node={node} disabled={disabled} change={change} list="outputAssignments" parameters={outputs} /> : null}
    </>
  );
}

export function CustomErrorPanel({ node, disabled, change }: NodeEdit) {
  const { body } = useEditor();
  const object = useObject(text(startOf(body)['object']));
  const items = objects(node['customErrorMessages']);
  const set = (next: readonly JsonObject[]): void => change({ ...node, customErrorMessages: [...next] });
  return (
    <section className="fb-part">
      <h3>Set Error Message Details</h3>
      <p className="lb-weak">The save stops, and the person sees these messages.</p>
      <Rows items={items} disabled={disabled} keepOne what="Error message" addLabel="Add Error Message" onAdd={() => set([...items, { errorMessage: '', isFieldError: false }])} onRemove={(i) => set(items.filter((_, n) => n !== i))}
        render={(m, i) => (
          <>
            <RadioGroup label="Where to Show the Error Message" disabled={disabled} value={m['isFieldError'] === true ? 'field' : 'page'} options={[{ value: 'page', label: 'In a window on a record page' }, { value: 'field', label: 'As an inline error on a field' }]}
              onChange={(v) => set(putAt(items, i, patch(m, { isFieldError: v === 'field', fieldSelection: v === 'field' ? text(m['fieldSelection']) : undefined })))} />
            {m['isFieldError'] === true && object ? <FieldInput object={object} value={text(m['fieldSelection'])} disabled={disabled} onChange={(v) => set(putAt(items, i, { ...m, fieldSelection: v }))} /> : null}
            <MergeText label="Error Message" required rows={3} disabled={disabled} value={text(m['errorMessage'])} onChange={(v) => change({ ...node, customErrorMessages: putAt(items, i, { ...m, errorMessage: v }) }, `message ${i}`)} />
          </>
        )} />
    </section>
  );
}

/** Map only; counting and adding up a collection are shown and kept. */
export function TransformPanel({ node, disabled, change }: NodeEdit) {
  const { objects: all, scope } = useEditor();
  const objectName = text(node['objectType']);
  const object = useObject(objectName);
  const groups = objects(node['transformValues']);
  const actions = groups.flatMap((g) => objects(g['transformValueActions']));
  const plain = groups.length <= 1 && actions.every((a) => a['transformType'] === 'Map');
  const source = text(groups[0]?.['transformValueReference']);
  const group = groups[0] ?? {};
  const setGroup = (next: JsonObject): void => change({ ...node, transformValues: [next] });
  const setActions = (next: readonly JsonObject[]): void => setGroup({ ...group, transformValueActions: [...next] });
  if (!plain) return <section className="fb-part"><h3>Transform</h3><p className="lb-weak">This element counts, adds up or joins collections. It runs, and it is kept as it is: {actions.map((a) => text(a['transformType'])).join(', ')}.</p></section>;
  return (
    <>
      <section className="fb-part lb-form">
        <h3>Source Data</h3>
        <ReferenceInput label="Source" disabled={disabled} value={source} accepts={(t) => t.type === 'record'} onChange={(v) => change(patch(node, { isCollection: v !== '' && scope.typeOf(v).collection, transformValues: [patch(group, { transformValueReference: v || undefined, transformValueActions: group['transformValueActions'] ?? [] })] as Json }))} />
        <h3>Target Data</h3>
        <Combobox label="Object" required searchable disabled={disabled} options={all} value={objectName || null} onChange={(v) => v && change({ ...node, dataType: 'SObject', objectType: v, transformValues: [{ ...group, transformValueActions: [] }] })} />
        <Checkbox label="Allow multiple values (collection)" disabled={disabled} checked={node['isCollection'] === true} onChange={(v) => change({ ...node, isCollection: v })} />
      </section>
      {object ? (
        <section className="fb-part">
          <h3>Map Fields</h3>
          <Rows items={actions} disabled={disabled} what="Mapping" addLabel="Add Field" onAdd={() => setActions([...actions, { transformType: 'Map', outputFieldApiName: '' }])} onRemove={(i) => setActions(actions.filter((_, n) => n !== i))}
            render={(a, i) => (
              <>
                <FieldInput label="Target Field" object={object} value={text(a['outputFieldApiName'])} disabled={disabled} onChange={(v) => setActions(putAt(actions, i, { ...a, outputFieldApiName: v }))} />
                <ValueInput label="Value" disabled={disabled} value={isObject(a['value']) ? a['value'] : undefined} accepts={(t) => t.type !== 'record'} onChange={(v) => setActions(putAt(actions, i, put(a, 'value', v)))} />
              </>
            )} />
        </section>
      ) : null}
    </>
  );
}
