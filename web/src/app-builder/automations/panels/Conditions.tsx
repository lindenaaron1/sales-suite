import type { ReactNode } from 'react';
import { Button, ButtonIcon, Combobox, Input } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import type { ValueType } from '../flow';
import { objects, patch, put, putAt, text } from '../model/body';
import { asksYesNo, conditionOperators, customLogic, logicKind, type LogicKind } from '../model/values';
import { ReferenceInput, ValueInput } from '../resources/ValueInput';
import { choicesOf, YES_NO_TYPE } from './types';

interface LogicProps {
  readonly label: string;
  readonly logic: string;
  readonly count: number;
  readonly disabled: boolean;
  readonly words?: { readonly and: string; readonly or: string; readonly custom: string };
  /** Entry for "no conditions at all", where a list may be empty. */
  readonly none?: { readonly label: string; readonly on: boolean; readonly choose: () => void };
  readonly onChange: (logic: string) => void;
}
const WORDS = { and: 'All Conditions Are Met (AND)', or: 'Any Condition Is Met (OR)', custom: 'Custom Condition Logic Is Met' };

/** "Condition Requirements": all, any, or own logic with the numbers of the conditions. */
export function LogicInput({ label, logic, count, disabled, words = WORDS, none, onChange }: LogicProps) {
  const kind = logicKind(logic);
  const options = [...(none ? [{ value: 'none', label: none.label }] : []), { value: 'and', label: words.and }, { value: 'or', label: words.or }, { value: 'custom', label: words.custom }];
  return (
    <>
      <Combobox label={label} options={options} disabled={disabled} value={none?.on ? 'none' : kind}
        onChange={(v) => { if (v === 'none') none?.choose(); else if (v !== kind || none?.on) onChange(v === 'custom' ? customLogic(kind, count) : (v as LogicKind)); }} />
      {kind === 'custom' && !none?.on ? <Input label="Condition Logic" required disabled={disabled} value={logic} onChange={onChange} hint="Example: 1 AND (2 OR 3)" /> : null}
    </>
  );
}

interface RowsProps<T> {
  readonly items: readonly T[];
  readonly disabled: boolean;
  readonly addLabel: string;
  readonly onAdd: () => void;
  readonly onRemove: (index: number) => void;
  /** Rows of which the first can't go: a condition must stay. */
  readonly keepOne?: boolean;
  readonly numbered?: boolean;
  readonly render: (item: T, index: number) => ReactNode;
  readonly what: string;
}
/** Rows with a number, a trash can and a button to add one more. */
export function Rows<T>({ items, disabled, addLabel, onAdd, onRemove, keepOne = false, numbered = false, render, what }: RowsProps<T>) {
  return (
    <div className="fb-rows">
      {items.map((item, i) => (
        <div key={i} className="fb-row" role="group" aria-label={`${what} ${i + 1}`}>
          {numbered ? <span className="fb-row-number">{i + 1}</span> : null}
          <div className="fb-row-main">{render(item, i)}</div>
          <ButtonIcon icon="utility:delete" label={`Delete ${what.toLowerCase()} ${i + 1}`} variant="border-filled" size="small" disabled={disabled || (keepOne && items.length === 1)} onClick={() => onRemove(i)} />
        </div>
      ))}
      <Button icon="utility:add" disabled={disabled} onClick={onAdd}>{addLabel}</Button>
    </div>
  );
}

/** Condition logic after a row is gone. Numbered logic names its conditions, so the person has to look at it. */
const logicAfter = (logic: string, count: number): string => (logicKind(logic) === 'custom' ? customLogic('and', count) : logic);

export interface ConditionsProps {
  /** What holds `conditionLogic` and `conditions`: an outcome, a filter, the visibility of a component. */
  readonly holder: JsonObject;
  readonly disabled: boolean;
  readonly onChange: (holder: JsonObject, key?: string) => void;
  readonly label?: string;
  readonly keepOne?: boolean;
  readonly accepts?: (type: ValueType, path: string) => boolean;
}
export function Conditions({ holder, disabled, onChange, label = 'Condition Requirements to Execute Outcome', keepOne = true, accepts }: ConditionsProps) {
  const list = objects(holder['conditions']);
  const logic = text(holder['conditionLogic']);
  const set = (conditions: readonly JsonObject[], key?: string): void => onChange({ ...holder, conditions: [...conditions] }, key);
  return (
    <div className="lb-form">
      <LogicInput label={label} logic={logic} count={list.length} disabled={disabled} onChange={(v) => onChange({ ...holder, conditionLogic: v }, 'logic')} />
      <Rows items={list} disabled={disabled} keepOne={keepOne} numbered={logicKind(logic) === 'custom'} what="Condition" addLabel="Add Condition"
        onAdd={() => set([...list, { leftValueReference: '', operator: 'EqualTo' }])}
        onRemove={(i) => onChange({ ...holder, conditions: list.filter((_, n) => n !== i), conditionLogic: logicAfter(logic, list.length - 1) })}
        render={(c, i) => <ConditionRow condition={c} disabled={disabled} accepts={accepts} onChange={(next, key) => set(putAt(list, i, next), key && `${key} ${i}`)} />} />
    </div>
  );
}

interface ConditionRowProps {
  readonly condition: JsonObject;
  readonly disabled: boolean;
  readonly accepts?: ConditionsProps['accepts'];
  readonly onChange: (condition: JsonObject, key?: string) => void;
}
function ConditionRow({ condition, disabled, accepts, onChange }: ConditionRowProps) {
  const { scope } = useEditor();
  const left = text(condition['leftValueReference']);
  const operator = text(condition['operator']);
  const type = scope.typeOf(left);
  const field = scope.field(left);
  const about = { recordField: /^\$Record(\.|$)/.test(left), choice: scope.isChoice(left), element: scope.isPlainElement(left) };
  const choose = (path: string): void => {
    const operators = conditionOperators(scope.typeOf(path), { recordField: false, choice: scope.isChoice(path), element: scope.isPlainElement(path) }, '');
    const keep = operators.some((o) => o.value === operator);
    onChange(patch(condition, { leftValueReference: path, operator: keep ? operator : operators.find((o) => o.value)?.value ?? 'EqualTo', ...(keep && scope.typeOf(path).type === type.type ? {} : { rightValue: undefined }) }));
  };
  const setOperator = (next: string): void => {
    const yesNo = asksYesNo(next);
    onChange(patch(condition, { operator: next, rightValue: yesNo === asksYesNo(operator) ? condition['rightValue'] : yesNo ? { booleanValue: true } : undefined }));
  };
  return (
    <>
      <ReferenceInput label="Resource" required elements value={left} disabled={disabled} accepts={accepts} onChange={choose} />
      <Combobox label="Operator" required disabled={disabled || left === ''} options={conditionOperators(type, about, operator).filter((o) => o.value)} value={operator} onChange={(v) => v && v !== operator && setOperator(v)} />
      <ValueInput label="Value" disabled={disabled || left === ''} value={condition['rightValue']} type={asksYesNo(operator) ? YES_NO_TYPE : operator === 'Contains' ? { ...type, collection: false } : operator === 'In' || operator === 'NotIn' ? { ...type, collection: true } : type}
        choices={asksYesNo(operator) ? null : choicesOf(field)} onChange={(v) => onChange(put(condition, 'rightValue', v))} />
    </>
  );
}
