import { Checkbox, Combobox, Input } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor, type NodeEdit } from '../editor/context';
import { isObject, nameOf, objects, patch, put, putAt, text } from '../model/body';
import { toolOf } from '../model/kinds';
import { logicKind } from '../model/values';
import { ReferenceInput, ValueInput } from '../resources/ValueInput';
import { Conditions, LogicInput, Rows } from './Conditions';
import { FieldCondition, FieldInput, useObject } from './fields';

/** Collection Sort and Collection Filter. */
export function CollectionPanel({ node, disabled, change }: NodeEdit) {
  const { scope } = useEditor();
  const reference = text(node['collectionReference']);
  const object = scope.objectOf(reference) ?? '';
  const filter = toolOf('collectionProcessors', node).id === 'CollectionFilter';
  const parts = { node, object, disabled, change };
  return (
    <section className="fb-part lb-form">
      <h3>{filter ? 'Select Collection to Filter' : 'Select Collection to Sort'}</h3>
      <ReferenceInput label="Collection Variable" required value={reference} disabled={disabled} accepts={(t) => t.collection} onChange={(v) => change({ ...node, collectionReference: v })} />
      {!reference ? null : !filter ? <SortOptions {...parts} />
        : node['formula'] ? <p className="lb-weak">This filter uses the formula <code>{text(node['formula'])}</code>. It is kept as it is.</p> : <ItemConditions {...parts} />}
    </section>
  );
}

type PartProps = Pick<NodeEdit, 'node' | 'disabled' | 'change'> & { readonly object: string };

function SortOptions({ node, object: name, disabled, change }: PartProps) {
  const object = useObject(name);
  const options = objects(node['sortOptions']);
  const set = (next: readonly JsonObject[]): void => change({ ...node, sortOptions: [...next] });
  const limit = node['limit'];
  return (
    <>
      <h3>Configure Sort Options</h3>
      <Rows items={options} disabled={disabled} keepOne what="Sort option" addLabel="Add Sort Option" onAdd={() => set([...options, { doesPutEmptyStringAndNullFirst: false, sortOrder: 'Asc' }])} onRemove={(i) => set(options.filter((_, n) => n !== i))}
        render={(o, i) => (
          <>
            {object ? <FieldInput label="Sort By" object={object} value={text(o['sortField'])} disabled={disabled} onChange={(v) => set(putAt(options, i, put(o, 'sortField', v || undefined)))} /> : null}
            <Combobox label="Sort Order" options={[{ value: 'Asc', label: 'Ascending' }, { value: 'Desc', label: 'Descending' }]} disabled={disabled} value={text(o['sortOrder']) || 'Asc'} onChange={(v) => v && set(putAt(options, i, { ...o, sortOrder: v }))} />
            <Checkbox label="Put empty string and null values first" disabled={disabled} checked={o['doesPutEmptyStringAndNullFirst'] === true} onChange={(v) => set(putAt(options, i, { ...o, doesPutEmptyStringAndNullFirst: v }))} />
          </>
        )} />
      <h3>How Many Items to Keep</h3>
      {isObject(limit) ? <ValueInput label="Maximum" type={{ type: 'int', collection: false }} disabled={disabled} value={limit} onChange={(v) => change(put(node, 'limit', v))} />
        : <Input type="number" label="Maximum" hint="Leave blank to keep all sorted items." min={1} disabled={disabled} value={typeof limit === 'number' ? limit : null} onChange={(v) => change(put(node, 'limit', v ?? undefined), 'limit')} />}
    </>
  );
}

/** A filter's conditions name the item they look at: `currentItem_Filter.Status`. The person chooses only the field. */
function ItemConditions({ node, object: name, disabled, change }: PartProps) {
  const object = useObject(name);
  const own = text(node['assignNextValueToReference']) || `currentItem_${nameOf(node)}`;
  const list = objects(node['conditions']);
  const logic = text(node['conditionLogic']);
  const plain = list.every((c) => { const left = text(c['leftValueReference']); return left === '' || left.startsWith(`${own}.`); });
  if (!object || !plain) return <Conditions holder={node} disabled={disabled} label="Condition Requirements" onChange={change} />;
  const set = (conditions: readonly JsonObject[]): void => change({ ...node, conditions: [...conditions] });
  return (
    <>
      <LogicInput label="Condition Requirements" logic={logic} count={list.length} disabled={disabled} onChange={(v) => change({ ...node, conditionLogic: v }, 'logic')} />
      <Rows items={list} disabled={disabled} keepOne numbered={logicKind(logic) === 'custom'} what="Condition" addLabel="Add Condition" onAdd={() => set([...list, { leftValueReference: '', operator: 'EqualTo' }])}
        onRemove={(i) => change({ ...node, conditions: list.filter((_, n) => n !== i), ...(logicKind(logic) === 'custom' && { conditionLogic: 'and' }) })}
        render={(c, i) => (
          <FieldCondition object={object} field={text(c['leftValueReference']).slice(own.length + 1)} operator={text(c['operator'])} value={c['rightValue']} disabled={disabled}
            onChange={(next) => set(putAt(list, i, patch(c, { leftValueReference: next.field ? `${own}.${next.field}` : '', operator: next.operator, rightValue: next.value })))} />
        )} />
    </>
  );
}
