import { Button, Checkbox, Combobox, DatePicker, Input, RadioGroup, TimePicker } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor, type NodeEdit } from '../editor/context';
import { freeName, nameOf, namesIn, objects, patch, put, putAt, text } from '../model/body';
import { mergeOf } from '../model/plan';
import { slotsOf } from '../model/slots';
import { ReferenceInput } from '../resources/ValueInput';
import { Conditions } from './Conditions';
import { NameInput } from './Names';

export const UNITS = [{ value: 'Minutes', label: 'Minutes' }, { value: 'Hours', label: 'Hours' }, { value: 'Days', label: 'Days' }, { value: 'Months', label: 'Months' }] as const;

/** A number and a unit, before or after some time. In the metadata "before" is a negative number. */
export function Offset({ amount, unit, disabled, sided, onChange }: { readonly amount: number; readonly unit: string; readonly disabled: boolean; readonly sided: boolean; readonly onChange: (amount: number, unit: string) => void }) {
  const before = amount < 0;
  return (
    <div className="fb-offset">
      <Input type="number" label="Offset Number" required min={sided ? 0 : 1} disabled={disabled} value={Math.abs(amount)} onChange={(v) => onChange((v ?? 0) * (before ? -1 : 1), unit)} />
      <Combobox label="Offset Options" required disabled={disabled} options={sided ? UNITS.flatMap((u) => [{ value: `${u.value} Before`, label: `${u.label} Before` }, { value: `${u.value} After`, label: `${u.label} After` }]) : UNITS} value={sided ? `${unit} ${before ? 'Before' : 'After'}` : unit}
        onChange={(v) => { if (!v) return; const [next, side] = v.split(' ') as [string, string | undefined]; onChange(Math.abs(amount) * (side === 'Before' ? -1 : 1), next); }} />
    </div>
  );
}

export function WaitPanel({ node, disabled, change }: NodeEdit) {
  const { body } = useEditor();
  const events = objects(node['waitEvents']);
  const byDate = node['elementSubtype'] === 'WaitDate';
  const set = (i: number, next: JsonObject, key?: string): void => change({ ...node, waitEvents: putAt(events, i, next) }, key && `${key} ${i}`);
  /** A new path goes on where the others are together again. */
  const toMerge = (): JsonObject => {
    const ways = slotsOf('waits', node).filter((s) => s.role !== 'fault');
    const next = ways.length > 1 ? mergeOf(body, nameOf(node)) : ways[0]?.target ?? null;
    return next === null ? {} : { connector: { targetReference: next } };
  };
  /** With conditions there is a Default Path too, for when none of them is met. */
  const setConditions = (i: number, on: boolean): void => {
    const next: JsonObject = { ...node, waitEvents: putAt(events, i, patch(events[i]!, { conditions: on ? [{ leftValueReference: '', operator: 'EqualTo' }] : undefined })) };
    const hadDefault = slotsOf('waits', node).some((s) => s.role === 'default');
    const { connector } = toMerge();
    if (on && !hadDefault) return change(put(next, 'defaultConnector', connector));
    const unused = !on && !objects(next['waitEvents']).some((e) => objects(e['conditions']).length > 0) && slotsOf('waits', next).find((s) => s.role === 'default')?.target === mergeOf(body, nameOf(node));
    change(unused ? put(next, 'defaultConnector', undefined) : next);
  };
  const add = (): void => {
    const name = freeName(namesIn(body), 'Resumed');
    change({ ...node, waitEvents: [...events, { conditionLogic: 'and', ...toMerge(), label: name.replaceAll('_', ' '), name, ...(byDate ? {} : { offset: 1, offsetUnit: 'Days' }) }] });
  };
  return (
    <>
      {events.map((e, i) => (
        <section key={i} className="fb-part lb-form">
          <h3>{byDate ? 'Resume Until' : 'Amount of Time to Wait'}</h3>
          {events.length > 1 ? <NameInput owner={e} disabled={disabled} onLabel={(v) => set(i, put(e, 'label', v), 'label')} /> : null}
          {objects(e['inputParameters']).length ? <p className="lb-weak">This wait was set up in an older way. It runs, and it is kept as it is.</p>
            : byDate ? <ResumeDate event={e} disabled={disabled} onChange={(next, key) => set(i, next, key)} />
              : <Offset sided={false} disabled={disabled} amount={typeof e['offset'] === 'number' ? e['offset'] : 0} unit={text(e['offsetUnit']) || 'Days'} onChange={(offset, offsetUnit) => set(i, { ...e, offset, offsetUnit }, 'offset')} />}
          <Checkbox label="Wait only when conditions are met" disabled={disabled} checked={objects(e['conditions']).length > 0} onChange={(v) => setConditions(i, v)} />
          {objects(e['conditions']).length ? <Conditions holder={e} label="Condition Requirements" disabled={disabled} onChange={(next, key) => set(i, next, key)} /> : null}
          {events.length > 1 ? <div className="lb-buttons"><Button variant="text-destructive" disabled={disabled} onClick={() => change({ ...node, waitEvents: events.filter((_, n) => n !== i) })}>Delete Path</Button></div> : null}
        </section>
      ))}
      <section className="fb-part"><Button icon="utility:add" disabled={disabled} onClick={add}>Add Path</Button></section>
    </>
  );
}

function ResumeDate({ event, disabled, onChange }: { readonly event: JsonObject; readonly disabled: boolean; readonly onChange: (event: JsonObject, key?: string) => void }) {
  const bySource = 'resumeDateReference' in event;
  const offset = typeof event['offset'] === 'number' ? event['offset'] : 0;
  return (
    <>
      <RadioGroup label="Date Source" disabled={disabled} value={bySource ? 'resource' : 'date'} options={[{ value: 'date', label: 'A specific date and time' }, { value: 'resource', label: 'A resource' }]}
        onChange={(v) => onChange(v === 'date' ? patch(event, { resumeDateReference: undefined }) : patch(event, { resumeDateReference: '', resumeDate: undefined, resumeTime: undefined }))} />
      {bySource ? <ReferenceInput label="Resume Date" required disabled={disabled} value={text(event['resumeDateReference'])} accepts={(t) => !t.collection && (t.type === 'date' || t.type === 'datetime')} onChange={(v) => onChange({ ...event, resumeDateReference: v })} />
        : (
          <>
            <DatePicker label="Resume Date" required disabled={disabled} value={text(event['resumeDate']) || null} onChange={(v) => onChange(put(event, 'resumeDate', v ?? undefined))} />
            <TimePicker label="Resume Time (UTC)" disabled={disabled} value={text(event['resumeTime']).slice(0, 5) || null} onChange={(v) => onChange(put(event, 'resumeTime', v ? `${v}:00.000Z` : undefined))} />
          </>
        )}
      <Offset sided disabled={disabled} amount={offset} unit={text(event['offsetUnit']) || 'Days'} onChange={(amount, unit) => onChange(patch(event, { offset: amount === 0 ? undefined : amount, offsetUnit: amount === 0 && unit === 'Days' ? undefined : unit }), 'offset')} />
    </>
  );
}
