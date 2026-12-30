import { useState } from 'react';
import { Button, Checkbox, CheckboxGroup, Combobox, InlineAlert, Input, Modal, RadioGroup, Textarea, useArea } from '../../../ui';
import type { FieldDef, JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import type { ValueType } from '../flow';
import { addNode, findResource, isObject, nameOf, patch, put, replaceNode, text, type Resource } from '../model/body';
import { lockedWhole, lockOf } from '../model/locks';
import { renameEverywhere } from '../model/rename';
import { missingIn, RESOURCE_TOOLS, resourceToolOf } from '../model/resources';
import { dataTypesFor, fixedValue, readValue } from '../model/values';
import { FieldInput, Filters, ObjectInput, useObject } from '../panels/fields';
import { useNameProblem } from '../panels/Names';
import { FormulaBox, MergeText } from './FormulaBox';
import { ReferenceInput, ValueInput } from './ValueInput';
import { useAskToClose, useDiffers } from '../../frame/leave';

interface PartProps {
  readonly node: JsonObject;
  readonly disabled: boolean;
  readonly change: (node: JsonObject) => void;
  readonly problem: (key: string) => string | null;
  /** The resource is in the flow already: its type stays. */
  readonly isOld: boolean;
}

export interface ResourceWindowProps {
  /** The API name of the resource to change; null for a new one. */
  readonly name: string | null;
  readonly onClose: () => void;
  /** Gets the API name of a new resource. */
  readonly onMade?: (name: string) => void;
}
/** "New Resource" and "Edit Variable", "Edit Formula", ... Nothing changes before Done. */
export function ResourceWindow({ name, onClose, onMade }: ResourceWindowProps) {
  const { body, dispatch, state } = useEditor();
  const old = name === null ? undefined : findResource(body, name);
  const [resource, setResource] = useState<Resource | null>(old ?? null);
  const [api, setApi] = useState(name ?? '');
  const [tried, setTried] = useState(false);
  const problemOf = useNameProblem();
  const tool = resource && resourceToolOf(resource);
  const lock = old ? lockOf(state.locks, old.kind, nameOf(old.node)) : null;
  const disabled = state.readOnly !== null || (old !== undefined && lockedWhole(state.locks, old.kind, nameOf(old.node)));
  const missing = resource ? missingIn(resource) : {};
  const nameProblem = problemOf(api, name ?? '');

  const choose = (id: string): void => {
    const next = RESOURCE_TOOLS.find((t) => t.id === id)!;
    setTried(false);
    setResource({ kind: next.kind, node: { ...(resource?.node['description'] ? { description: resource.node['description'] } : {}), ...next.start } });
  };
  const done = (): void => {
    if (disabled) { onClose(); return; }
    setTried(true);
    if (!resource || nameProblem || Object.keys(missing).length) return;
    if (old) {
      const changed = replaceNode(body, old.kind, name!, resource.node);
      dispatch({ type: 'edit', body: renameEverywhere(changed, name!, api) });
    } else dispatch({ type: 'edit', body: addNode(body, { kind: resource.kind, node: { ...resource.node, name: api } }) });
    onClose();
    if (!old) onMade?.(api);
  };
  const parts: PartProps | null = resource && { node: resource.node, disabled, change: (node) => setResource({ kind: resource.kind, node }), problem: (key) => (tried ? missing[key] ?? null : null), isOld: old !== undefined };
  const { close } = useAskToClose(useDiffers(resource, api), onClose);
  return (
    <Modal title={old ? `${disabled ? 'View' : 'Edit'} ${tool!.label}` : 'New Resource'} size="medium" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={!resource} onClick={done}>Done</Button></>}>
      <div className="lb-form fb-resource">
        {lock ? <InlineAlert variant="info">{lock}</InlineAlert> : null}
        {old ? null : <Combobox label="Resource Type" required placeholder="Select..." options={RESOURCE_TOOLS.map((t) => ({ value: t.id, label: t.label, description: t.description }))} value={tool?.id ?? null} onChange={(v) => v && choose(v)} />}
        {resource && parts && tool ? (
          <>
            <Input label="API Name" required maxLength={80} disabled={disabled} value={api} onChange={setApi} error={tried || (api !== '' && api !== name) ? nameProblem : null} />
            {tool.id === 'Stage' ? null : <Textarea label="Description" rows={2} disabled={disabled} value={text(resource.node['description'])} onChange={(v) => parts.change(put(resource.node, 'description', v || undefined))} />}
            <Settings key={tool.id} id={tool.id} {...parts} />
          </>
        ) : null}
      </div>
    </Modal>
  );
}

function Settings({ id, ...p }: PartProps & { readonly id: string }) {
  switch (id) {
    case 'Variable': return <Variable {...p} />;
    case 'Constant': return <><DataType kind="constant" {...p} /><FixedValue label="Value" {...p} /></>;
    case 'Formula': return <Formula {...p} />;
    case 'TextTemplate': return <Template {...p} />;
    case 'Choice': return <Choice {...p} />;
    case 'Stage': return <Stage {...p} />;
    default: return <ChoiceSet id={id} {...p} />;
  }
}

const TYPES: Readonly<Record<string, ValueType['type']>> = { Number: 'double', Currency: 'double', Boolean: 'boolean', Date: 'date', DateTime: 'datetime', SObject: 'record' };
const typeOf = (node: JsonObject): ValueType => ({ type: TYPES[text(node['dataType'])] ?? 'string', collection: false });

function DataType({ node, disabled, change, problem, isOld, kind }: PartProps & { readonly kind: 'variable' | 'constant' | 'formula' | 'choice' }) {
  const data = text(node['dataType']);
  const numeric = data === 'Number' || data === 'Currency';
  return (
    <>
      <Combobox label="Data Type" required placeholder="Select..." disabled={disabled || isOld} options={dataTypesFor(kind, data)} value={data || null} error={problem('dataType')}
        onChange={(v) => { if (v && v !== data) change(patch(node, { dataType: v, value: undefined, objectType: undefined, scale: v === 'Number' || v === 'Currency' ? 2 : undefined })); }} />
      {numeric && kind !== 'choice' ? <Input type="number" label="Decimal Places" min={0} max={17} disabled={disabled} value={typeof node['scale'] === 'number' ? node['scale'] : null} onChange={(v) => change(put(node, 'scale', v ?? undefined))} /> : null}
    </>
  );
}

function Variable(p: PartProps) {
  const { node, disabled, change, problem, isOld } = p;
  const collection = node['isCollection'] === true;
  const record = node['dataType'] === 'SObject';
  const uses = [...(node['isInput'] === true ? ['input'] : []), ...(node['isOutput'] === true ? ['output'] : [])];
  return (
    <>
      <DataType kind="variable" {...p} />
      <Checkbox label="Allow multiple values (collection)" disabled={disabled || isOld} checked={collection} onChange={(v) => change(patch(node, { isCollection: v, value: undefined }))} />
      {record ? <><ObjectInput value={text(node['objectType'])} disabled={disabled || isOld} onChange={(v) => change({ ...node, objectType: v })} />{problem('objectType') ? <p className="fb-bad">{problem('objectType')}</p> : null}</> : null}
      {record || collection || !node['dataType'] ? null : <ValueInput label="Default Value" type={typeOf(node)} disabled={disabled} value={node['value']} onChange={(v) => change(put(node, 'value', v))} />}
      <CheckboxGroup label="Availability Outside the Automation" disabled={disabled} value={uses} options={[{ value: 'input', label: 'Available for input' }, { value: 'output', label: 'Available for output' }]} onChange={(v) => change({ ...node, isInput: v.includes('input'), isOutput: v.includes('output') })} />
    </>
  );
}

/** A constant takes only a typed value, no resource. */
function FixedValue({ node, disabled, change, label }: PartProps & { readonly label: string }) {
  const { timeZone } = useArea();
  const given = readValue(node['value']);
  const [typed, setTyped] = useState(given.kind === 'fixed' ? given.text : '');
  const [wrong, setWrong] = useState<string | null>(null);
  const leave = (): void => {
    const next = fixedValue(typed, typeOf(node).type, timeZone);
    if (typeof next === 'string') { setWrong(next); return; }
    setWrong(null);
    change(put(node, 'value', next));
  };
  if (node['dataType'] === 'Boolean') return <Combobox label={label} disabled={disabled} noneOption options={[{ value: 'true', label: 'True' }, { value: 'false', label: 'False' }]} value={given.kind === 'fixed' ? given.text : null} onChange={(v) => change(put(node, 'value', v ? { booleanValue: v === 'true' } : undefined))} />;
  return <Input label={label} disabled={disabled} value={typed} error={wrong} onChange={setTyped} onBlur={leave} />;
}

function Formula(p: PartProps) {
  const { node, disabled, change, problem } = p;
  return <><DataType kind="formula" {...p} /><FormulaBox label="Formula" required rows={8} dataType={text(node['dataType']) || 'String'} disabled={disabled} error={problem('expression')} value={text(node['expression'])} onChange={(v) => change({ ...node, expression: v })} /></>;
}

function Template({ node, disabled, change, problem }: PartProps) {
  const plain = node['isViewedAsPlainText'] === true;
  return (
    <>
      <RadioGroup label="View as" look="button" disabled={disabled} value={plain ? 'plain' : 'rich'} options={[{ value: 'rich', label: 'Rich Text' }, { value: 'plain', label: 'Plain Text' }]} onChange={(v) => change({ ...node, isViewedAsPlainText: v === 'plain' })} />
      <MergeText label="Body" required rows={8} disabled={disabled} error={problem('text')} value={text(node['text'])} onChange={(v) => change({ ...node, text: v })} />
      {plain ? null : <p className="lb-weak">Rich text is written with HTML tags, such as &lt;b&gt;bold&lt;/b&gt;.</p>}
    </>
  );
}

function Choice(p: PartProps) {
  const { node, disabled, change, problem } = p;
  return (
    <>
      <MergeText label="Choice Label" required rows={2} disabled={disabled} error={problem('choiceText')} value={text(node['choiceText'])} onChange={(v) => change({ ...node, choiceText: v })} />
      <DataType kind="choice" {...p} />
      <ValueInput label="Choice Value" type={typeOf(node)} disabled={disabled} value={node['value']} onChange={(v) => change(put(node, 'value', v))} />
      {isObject(node['userInput']) ? <InlineAlert variant="warning">This choice has a text box of its own. It is kept, but it isn't shown. Use a text component that shows when the choice is selected.</InlineAlert> : null}
    </>
  );
}

function Stage({ node, disabled, change, problem }: PartProps) {
  return (
    <>
      <Input label="Label" required disabled={disabled} error={problem('label')} value={text(node['label'])} onChange={(v) => change({ ...node, label: v })} />
      <Input type="number" label="Order" required min={1} disabled={disabled} value={typeof node['stageOrder'] === 'number' ? node['stageOrder'] : null} onChange={(v) => change({ ...node, stageOrder: v ?? 1 })} />
      <Checkbox label="Active by default" disabled={disabled} checked={node['isActive'] === true} onChange={(v) => change({ ...node, isActive: v })} />
    </>
  );
}

const isPicklist = (f: FieldDef): boolean => f.type === 'picklist' || f.type === 'multipicklist';
const SORTS = [{ value: 'none', label: 'Not Sorted' }, { value: 'Asc', label: 'Ascending' }, { value: 'Desc', label: 'Descending' }] as const;

function ChoiceSet({ id, node, disabled, change, problem }: PartProps & { readonly id: string }) {
  const { scope } = useEditor();
  const collection = text(node['collectionReference']);
  const picklist = id === 'PicklistChoiceSet';
  const name = id === 'CollectionChoiceSet' ? scope.objectOf(collection) ?? '' : text(node[picklist ? 'picklistObject' : 'object']);
  const object = useObject(name);
  const said = (key: string) => (problem(key) ? <p className="fb-bad">{problem(key)}</p> : null);
  const sort = (field: string | null) => <Combobox label="Sort Order" disabled={disabled} options={SORTS} value={text(node['sortOrder']) || 'none'} onChange={(v) => { if (v) change(patch(node, v === 'none' ? { sortOrder: undefined, sortField: undefined } : { sortOrder: v, ...(field !== null && { sortField: text(node['sortField']) || field }) })); }} />;
  if (picklist) {
    return (
      <>
        <ObjectInput value={name} disabled={disabled} onChange={(v) => change({ ...node, picklistObject: v, picklistField: '' })} />{said('picklistObject')}
        {object ? <FieldInput object={object} only={isPicklist} value={text(node['picklistField'])} disabled={disabled} onChange={(v) => change({ ...node, picklistField: v, dataType: object.byName.get(v.toLowerCase())?.type === 'multipicklist' ? 'Multipicklist' : 'Picklist' })} /> : null}{said('picklistField')}
        {sort(null)}
      </>
    );
  }
  const limit = node['limit'];
  return (
    <>
      {id === 'CollectionChoiceSet' ? <ReferenceInput label="Record Collection" required disabled={disabled} error={problem('collectionReference')} value={collection} accepts={(t) => t.collection && t.type === 'record'} onChange={(v) => change({ ...node, collectionReference: v, displayField: '' })} />
        : <><ObjectInput value={name} disabled={disabled} onChange={(v) => change(patch(node, { object: v, filters: undefined, displayField: '', valueField: 'Id', sortField: undefined }))} />{said('object')}</>}
      {object ? (
        <>
          {id === 'RecordChoiceSet' ? <Filters holder={node} object={name} disabled={disabled} noneLabel={`None - Get All ${object.def.labelPlural}`} onChange={(next) => change(Array.isArray(next['filters']) && next['filters'].length === 0 ? put(next, 'filters', undefined) : next)} /> : null}
          <FieldInput label="Choice Label" object={object} value={text(node['displayField'])} disabled={disabled} onChange={(v) => change({ ...node, displayField: v })} />{said('displayField')}
          <FieldInput label="Choice Value" object={object} value={text(node['valueField'])} disabled={disabled} onChange={(v) => change({ ...node, valueField: v })} />{said('valueField')}
          {id === 'RecordChoiceSet' ? (
            <>
              {sort('Name')}
              {node['sortOrder'] ? <FieldInput label="Sort By" object={object} value={text(node['sortField'])} disabled={disabled} onChange={(v) => change({ ...node, sortField: v })} /> : null}
              {isObject(limit) ? null : <Input type="number" label="Choice Limit" min={1} max={200} hint="At most 200 choices show." disabled={disabled} value={typeof limit === 'number' ? limit : null} onChange={(v) => change(put(node, 'limit', v ?? undefined))} />}
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}
