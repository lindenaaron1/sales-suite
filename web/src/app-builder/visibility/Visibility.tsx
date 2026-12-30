import { useMemo, useRef, useState, type RefObject } from 'react';
import { Button, ButtonIcon, Checkbox, Combobox, DatePicker, DateTimeInput, Input, Popover, RadioGroup, Section } from '../../ui';
import { OPERATOR_LABELS, operatorsFor, ruleSource, SHOWN, type DescribeView, type RuleOperator, type VisibilityRule } from '../engine';
import { useDescribe } from '../frame/context';
import {
  FORM_FACTOR, filterProblem, filterTypeOf, filterWords, logicChoice, logicProblem, logicText, needsValue, recordField, sourceOf, startFilter, withCriteria, withField,
  type Criterion, type FilterType, type LogicChoice, type Source,
} from './filters';
import { SelectField } from './SelectField';


/** Looks a left side up in the tables it goes through: the page's object, the user, and the first lookup on the way. */
function useSource(object: string | null): (leftValue: string) => Source {
  const own = useDescribe(object);
  const user = useDescribe('User');
  const [step, setStep] = useState<string | null>(null);
  const further = useDescribe(step);
  return useMemo(() => {
    const known = new Map<string, DescribeView>([own, user, further].flatMap((d) => (d ? [[d.name, d] as const] : [])));
    return (leftValue) => sourceOf(leftValue, own, (name) => {
      const found = known.get(name) ?? null;
      if (!found && step !== name) queueMicrotask(() => setStep(name));
      return found;
    });
  }, [own, user, further, step]);
}

export interface VisibilityProps {
  readonly rule: VisibilityRule | null;
  readonly onChange: (rule: VisibilityRule | null) => void;
  /** The object of the page; null when the page has no record. */
  readonly object: string | null;
  readonly title?: string;
  readonly disabled?: boolean;
  /** Whether a component is on the page at all; undefined for what can't be switched off. */
  readonly switchedOn?: boolean;
  readonly onSwitch?: (on: boolean) => void;
}

/** "Set Component Visibility": the filters that decide who sees something, and when. */
export function Visibility({ rule, onChange, object, title = 'Set Component Visibility', disabled = false, switchedOn, onSwitch }: VisibilityProps) {
  const sourceFor = useSource(object);
  const [editing, setEditing] = useState<number | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const list = rule?.criteria ?? [];
  const choice = rule ? logicChoice(rule) : 'all';
  const [customOpen, setCustomOpen] = useState(false);
  const shownChoice: LogicChoice = customOpen ? 'custom' : choice;
  const finish = (c: Criterion): void => {
    if (editing === null) return;
    onChange(withCriteria(rule, editing < list.length ? list.map((x, i) => (i === editing ? c : x)) : [...list, c]));
    setEditing(null);
  };
  return (
    <Section title={title}>
      {switchedOn === undefined ? null : <Checkbox label={SHOWN.label} disabled={disabled} checked={switchedOn} onChange={(on) => onSwitch?.(on)} />}
      <h4 className="lb-group">Filters</h4>
      <ol className="lb-rows">
        {list.map((c, i) => {
          const words = filterWords(c, sourceFor(c.leftValue));
          return (
            <li key={i}>
              <span className="lb-row-number">{i + 1}</span>
              <button type="button" className="lb-row-link" disabled={disabled} onClick={(e) => { anchor.current = e.currentTarget; setEditing(i); }}>{words}</button>
              {disabled ? null : <ButtonIcon icon="utility:close" size="small" label={`Delete filter ${i + 1}`} onClick={() => onChange(withCriteria(rule, list.filter((_, n) => n !== i)))} />}
            </li>
          );
        })}
        {editing !== null && editing === list.length ? <li><span className="lb-row-number">{list.length + 1}</span><span>New Filter</span></li> : null}
      </ol>
      {disabled ? (list.length ? null : <p className="lb-weak">Always shown.</p>) : <Button icon="utility:add" onClick={(e) => { anchor.current = e.currentTarget; setEditing(list.length); }}>Add Filter</Button>}
      {rule && list.length > 1 ? (
        <div className="lb-form">
          <Combobox label="Filter Logic" disabled={disabled} value={shownChoice} options={[{ value: 'all', label: 'All filters are true' }, { value: 'any', label: 'Any filter is true' }, { value: 'custom', label: 'Custom logic' }]}
            onChange={(v) => { setCustomOpen(v === 'custom'); onChange({ ...rule, booleanFilter: logicText(v as LogicChoice, rule) ?? null }); }} />
          {shownChoice === 'custom' ? <Input label="Custom Logic" required disabled={disabled} hint="For example 1 AND (2 OR 3)" value={rule.booleanFilter ?? ''} error={logicProblem(rule.booleanFilter ?? '', list.length)} onChange={(v) => onChange({ ...rule, booleanFilter: v })} /> : null}
        </div>
      ) : null}
      {editing !== null ? <FilterPopover key={editing} anchor={anchor} start={list[editing] ?? startFilter(object ? 'record' : 'device')} object={object} sourceFor={sourceFor} onClose={() => setEditing(null)} onDone={finish} /> : null}
    </Section>
  );
}

interface FilterPopoverProps {
  readonly anchor: RefObject<HTMLElement | null>;
  readonly start: Criterion;
  readonly object: string | null;
  readonly sourceFor: (leftValue: string) => Source;
  readonly onClose: () => void;
  readonly onDone: (c: Criterion) => void;
}
function FilterPopover({ anchor, start, object, sourceFor, onClose, onDone }: FilterPopoverProps) {
  const [type, setType] = useState<FilterType>(filterTypeOf(start.leftValue));
  const [c, setC] = useState(start);
  const [tried, setTried] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const describe = useDescribe(object);
  const source = sourceFor(c.leftValue);
  const operators = type === 'device' ? (['EQUAL', 'NE'] as const) : operatorsFor(source.type);
  const missing = tried ? filterProblem(c) : null;
  const done = (): void => { setTried(true); if (!filterProblem(c)) onDone(needsValue(c.operator) ? c : { ...c, rightValue: null }); };
  const fields = useMemo(() => (describe?.fields ?? []).map((f) => ({ value: f.name, label: f.label })).sort((a, b) => a.label.localeCompare(b.label)), [describe]);
  const setField = (leftValue: string): void => setC(withField(c, leftValue, sourceFor(leftValue).type));
  const types = [...(object ? [{ value: 'record' as const, label: 'Record Field' }] : []), { value: 'device' as const, label: 'Device' }, { value: 'advanced' as const, label: 'Advanced' }];
  return (
    <>
      {/* Popovers lie above windows, so this one would cover "Select field". */}
      <Popover open={!selecting} anchor={anchor} onClose={onClose} side="left" align="start" label="Filter" size="large" footer={<div className="lb-end"><Button variant="brand" onClick={done}>Done</Button></div>}>
        <div className="lb-form">
          <RadioGroup label="Filter Type" required look="button" value={type} options={types} onChange={(v) => { setType(v); setC(startFilter(v)); setTried(false); }} />
          {type === 'record' ? <Combobox label="Field" required searchable placeholder="Search fields..." options={fields} value={ruleSource(c.leftValue).path || null} error={missing === 'field' ? 'Complete this field.' : null} onChange={(v) => setField(v ? recordField(v) : '')} /> : null}
          {type === 'device' ? <Combobox label="Field" required options={[{ value: FORM_FACTOR, label: 'Form Factor' }]} value={FORM_FACTOR} onChange={() => undefined} /> : null}
          {type === 'advanced' ? (
            <div className={missing === 'field' ? 'slds-form-element slds-has-error' : 'slds-form-element'}>
              <span className="slds-form-element__label"><abbr className="slds-required" title="required">*</abbr>Field</span>
              <div className="lb-chosen-field"><span>{c.leftValue ? source.label : 'No field selected'}</span><Button onClick={() => setSelecting(true)}>Select</Button></div>
              {missing === 'field' ? <div className="slds-form-element__help">Complete this field.</div> : null}
            </div>
          ) : null}
          <Combobox label="Operator" required value={c.operator} options={operators.map((o) => ({ value: o, label: OPERATOR_LABELS[o] }))} onChange={(v) => v && setC({ ...c, operator: v as RuleOperator })} />
          {needsValue(c.operator) ? <FilterValue source={source} value={c.rightValue} error={missing === 'value' ? 'Complete this field.' : null} onChange={(rightValue) => setC({ ...c, rightValue })} /> : null}
        </div>
      </Popover>
      {selecting ? <SelectField object={object} onClose={() => setSelecting(false)} onChoose={(v) => { setField(v); setSelecting(false); }} /> : null}
    </>
  );
}

const NUMBERS = ['currency', 'double', 'int', 'percent'];

interface FilterValueProps {
  readonly source: Source;
  readonly value: string | null;
  readonly error: string | null;
  readonly onChange: (value: string | null) => void;
}
/** The value to compare with, in the shape of the field: a list, a number, a day, or words. */
export function FilterValue({ source, value, error, onChange }: FilterValueProps) {
  const shared = { label: 'Value', required: true, error };
  if (source.choices) return <Combobox {...shared} searchable={source.choices.length > 10} options={source.choices} value={value} onChange={onChange} />;
  if (NUMBERS.includes(source.type)) return <Input {...shared} type="number" scale={null} value={value === null || value === '' ? null : Number(value)} onChange={(n) => onChange(n === null ? null : String(n))} />;
  if (source.type === 'date') return <DatePicker {...shared} value={value} onChange={onChange} />;
  if (source.type === 'datetime') return <DateTimeInput {...shared} value={value} onChange={onChange} />;
  return <Input {...shared} value={value ?? ''} onChange={(v) => onChange(v || null)} />;
}
