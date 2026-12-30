import { useState } from 'react';
import { Button, ButtonIcon, Combobox, Input, RadioGroup } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor, type NodeEdit } from '../editor/context';
import { flowType, freeName, labelOf, nameOf, namesIn, objects, patch, put, putAt, text } from '../model/body';
import { mergeOf } from '../model/plan';
import { assignmentOperators } from '../model/values';
import { ReferenceInput, ValueInput } from '../resources/ValueInput';
import { Conditions, Rows } from './Conditions';
import { NameInput } from './Names';
import { choicesOf } from './types';

export function AssignmentPanel({ node, disabled, change }: NodeEdit) {
  const { scope } = useEditor();
  const items = objects(node['assignmentItems']);
  const set = (next: readonly JsonObject[]): void => change({ ...node, assignmentItems: [...next] });
  return (
    <section className="fb-part">
      <h3>Set Variable Values</h3>
      <p className="lb-weak">Each variable is modified by the operator and value combination.</p>
      <Rows items={items} disabled={disabled} keepOne what="Assignment" addLabel="Add Assignment" onAdd={() => set([...items, { assignToReference: '', operator: 'Assign' }])} onRemove={(i) => set(items.filter((_, n) => n !== i))}
        render={(item, i) => {
          const to = text(item['assignToReference']);
          const operator = text(item['operator']);
          const type = scope.typeOf(to);
          const one = operator === 'Assign' || !type.collection ? type : null;
          const target = (path: string): void => {
            const operators = assignmentOperators(scope.typeOf(path), '').map((o) => o.value);
            set(putAt(items, i, patch(item, { assignToReference: path, operator: operators.includes(operator) ? operator : scope.typeOf(path).collection ? 'Add' : 'Assign', ...(scope.typeOf(path).type === type.type ? {} : { value: undefined }) })));
          };
          return (
            <>
              <ReferenceInput label="Variable" required writable value={to} disabled={disabled} accepts={(t, path) => isWritable(scope.program.resources.get(path)?.kind, path, t.type)} onChange={target} />
              <Combobox label="Operator" required disabled={disabled || !to} options={assignmentOperators(type, operator)} value={operator} onChange={(v) => v && set(putAt(items, i, { ...item, operator: v }))} />
              <ValueInput label="Value" disabled={disabled || !to} type={operator === 'AssignCount' ? null : one} choices={choicesOf(scope.field(to))} resourceOnly={operator === 'AssignCount'} value={item['value']} onChange={(v) => set(putAt(items, i, put(item, 'value', v)))} />
            </>
          );
        }} />
    </section>
  );
}
/** Variables, fields inside record variables and of the triggering record, and the stages. */
const isWritable = (kind: string | undefined, path: string, type: string): boolean => (path.includes('.') ? !path.startsWith('$Record__Prior.') && !path.startsWith('$User.') && !path.startsWith('$Flow.Current') : kind === 'variables' || (path === '$Record' && type === 'record')) || path === '$Flow.CurrentStage';

/** Outcomes at the left, the chosen one at the right of the list, the default outcome last. */
export function DecisionPanel({ node, disabled, change }: NodeEdit) {
  const { body } = useEditor();
  const rules = objects(node['rules']);
  const [at, setAt] = useState(0);
  const isDefault = at >= rules.length;
  const rule = rules[at];
  const set = (next: readonly JsonObject[], key?: string): void => change({ ...node, rules: [...next] }, key);
  const setRule = (next: JsonObject, key?: string): void => set(putAt(rules, at, next), key && `${key} ${at}`);
  const add = (): void => {
    const n = rules.length + 1;
    const next = mergeOf(body, nameOf(node));
    set([...rules, { conditionLogic: 'and', conditions: [{ leftValueReference: '', operator: 'EqualTo' }], ...(next !== null && { connector: { targetReference: next } }), label: `New Outcome ${n}`, name: freeName(namesIn(body), `New_Outcome_${n}`) }]);
    setAt(rules.length);
  };
  const move = (by: number): void => {
    const next = [...rules];
    next.splice(at + by, 0, ...next.splice(at, 1));
    set(next);
    setAt(at + by);
  };
  const defaultLabel = text(node['defaultConnectorLabel']);
  return (
    <section className="fb-part">
      <h3>Outcomes</h3>
      <p className="lb-weak">Make an outcome for each path the automation can take, and say which conditions lead to it.</p>
      <div className="fb-split">
        <div className="fb-split-list">
          <div className="fb-split-head"><strong>Outcome Order</strong><ButtonIcon icon="utility:add" label="Add outcome" variant="border-filled" size="small" disabled={disabled} onClick={add} /></div>
          <ul>
            {rules.map((r, i) => <li key={nameOf(r) || i}><button type="button" aria-current={i === at} onClick={() => setAt(i)}>{labelOf(r)}</button></li>)}
            <li><button type="button" aria-current={isDefault} onClick={() => setAt(rules.length)}>{defaultLabel || 'Default Outcome'} <span className="lb-weak">(default)</span></button></li>
          </ul>
        </div>
        <div className="fb-split-main lb-form">
          {rule ? (
            <>
              <NameInput owner={rule} labels={{ label: 'Label', name: 'Outcome API Name' }} disabled={disabled} onLabel={(label) => setRule(put(rule, 'label', label), 'label')} />
              <Conditions key={at} holder={rule} disabled={disabled} onChange={setRule} />
              {flowType(body) === 'record' ? (
                <RadioGroup label="When to Execute Outcome" disabled={disabled} value={rule['doesRequireRecordChangedToMeetCriteria'] === true ? 'changed' : 'always'} onChange={(v) => setRule(put(rule, 'doesRequireRecordChangedToMeetCriteria', v === 'changed'))}
                  options={[{ value: 'always', label: 'If the condition requirements are met' }, { value: 'changed', label: 'Only if the record that triggered the automation to run is updated to meet the condition requirements' }]} />
              ) : null}
              <div className="lb-buttons">
                <Button icon="utility:up" disabled={disabled || at === 0} onClick={() => move(-1)}>Move Up</Button><Button icon="utility:down" disabled={disabled || at === rules.length - 1} onClick={() => move(1)}>Move Down</Button>
                <Button variant="text-destructive" disabled={disabled || rules.length === 1} onClick={() => { set(rules.filter((_, i) => i !== at)); setAt(Math.max(0, at - 1)); }}>Delete Outcome</Button>
              </div>
            </>
          ) : <Input label="Label" required disabled={disabled} value={defaultLabel} onChange={(v) => change(put(node, 'defaultConnectorLabel', v), 'default label')} hint="The path the automation takes when no outcome's conditions are met." />}
        </div>
      </div>
    </section>
  );
}

export function LoopPanel({ node, disabled, change }: NodeEdit) {
  return (
    <section className="fb-part lb-form">
      <h3>Select Collection Variable</h3>
      <ReferenceInput label="Collection Variable" required value={text(node['collectionReference'])} disabled={disabled} accepts={(t) => t.collection} onChange={(v) => change({ ...node, collectionReference: v })} />
      <h3>Specify Direction for Iterating Over Collection</h3>
      <RadioGroup label="Direction" disabled={disabled} value={node['iterationOrder'] === 'Desc' ? 'Desc' : 'Asc'} onChange={(v) => change({ ...node, iterationOrder: v })} options={[{ value: 'Asc', label: 'First item to last item' }, { value: 'Desc', label: 'Last item to first item' }]} />
      <h3>Select Loop Variable</h3>
      <ReferenceInput label="Loop Variable" value={text(node['assignNextValueToReference'])} disabled={disabled} accepts={(t, path) => !t.collection && !path.includes('.')} onChange={(v) => change(put(node, 'assignNextValueToReference', v || undefined))} />
      <p className="lb-weak">Without a loop variable, use "Current Item from Loop {labelOf(node)}".</p>
    </section>
  );
}

